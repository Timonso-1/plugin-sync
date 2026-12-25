import { createHmac } from "node:crypto";
import { createServer, type AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import type { AssignmentRow, ServerRow } from "@/lib/db";
import type { InstalledJar } from "@/lib/inventory";
import { axisTicks } from "@/lib/chart";
import { MAX_CONFIG_BYTES } from "@/lib/configs";
import { readPluginMeta } from "@/lib/jar";
import { buildMatrix } from "@/lib/matrix";
import { buildUpdateEmbeds } from "@/lib/notify";
import { inspectPlugins, needsAttention } from "@/lib/plugin-health";
import { ping } from "@/lib/players";
import { inWindow, planRollout } from "@/lib/rollout";
import { concerns, findLoadErrors } from "@/lib/server-log";
import { javaVersion, parseVersionHistory } from "@/lib/server-overview";
import { formatBytes, formatDuration, mapLimit, parseAddress, parsePluginDir, parseSourceRef, parseTime, safeJarName } from "@/lib/util";
import { verifyGithubSignature } from "@/lib/webhook";
import nextConfig from "../next.config";
import { makeJar } from "./helpers/jar";

describe("safeJarName", () => {
  it.each([
    ["Plugin-1.0.jar", "Plugin-1.0.jar"],
    ["../../server.jar", "server.jar"],
    ["C:\\Temp\\a b.JAR", "a b.JAR"],
    ["plugin.zip", null],
    [".jar", null],
    ["", null],
  ])("%s -> %s", (input, expected) => expect(safeJarName(input)).toBe(expected));
});

describe("parsePluginDir", () => {
  it("lässt den Hauptordner auf keinem Weg zu", () => {
    for (const value of ["/", ".", "/.", "./", "//./", "..", "plugins/..", "/./plugins"]) {
      expect(parsePluginDir(value), value).toBeNull();
    }
    expect(parsePluginDir("")).toBe("/plugins");
    expect(parsePluginDir("mods/")).toBe("/mods");
    expect(parsePluginDir(".hidden/plugins")).toBe("/.hidden/plugins");
  });
});

describe("Größenlimit der Server Actions", () => {
  it("lässt eine Config in voller Größe samt Formular durch", () => {
    const limit = String(nextConfig.experimental?.serverActions?.bodySizeLimit ?? "1mb");
    expect(Number.parseInt(limit, 10) * 1024 * 1024).toBeGreaterThan(1.5 * MAX_CONFIG_BYTES);
  });
});

describe("parseSourceRef", () => {
  it.each([
    ["github", "Timonso-1/plugin-sync", "Timonso-1/plugin-sync"],
    ["github", "https://github.com/Timonso-1/plugin-sync/releases", "Timonso-1/plugin-sync"],
    ["github", "https://github.com/Timonso-1/plugin-sync.git", "Timonso-1/plugin-sync"],
    ["github", "plugin-sync", null],
    ["github", "../..", null],
    ["github", "a/b/c", null],
    ["modrinth", "worldedit", "worldedit"],
    ["modrinth", "https://modrinth.com/plugin/worldedit/versions?l=paper", "worldedit"],
    ["modrinth", "a/b", null],
    ["hangar", "https://hangar.papermc.io/ViaVersion/ViaVersion/versions", "ViaVersion"],
    ["hangar", "ViaVersion", "ViaVersion"],
    ["hangar", "a/b", null],
  ] as const)("%s: %s -> %s", (source, input, expected) => expect(parseSourceRef(source, input)).toBe(expected));
});

const makeServer = (id: number, extra: Partial<ServerRow> = {}): ServerRow => ({
  id,
  name: `S${id}`,
  pelican_id: `s${id}`,
  plugin_dir: "/plugins",
  auto_restart: 1,
  kind: "managed",
  start_check: 1,
  canary: 0,
  window_start: null,
  window_end: null,
  only_empty: 0,
  ping_address: null,
  ...extra,
});

describe("planRollout", () => {
  const entry = (server_id: number, installed: string | null, extra: Partial<AssignmentRow> = {}): AssignmentRow => ({
    plugin_id: 1,
    server_id,
    installed_version: installed,
    skipped_version: null,
    verified_version: null,
    ...extra,
  });
  const plan = (assignments: AssignmentRow[], servers: ServerRow[], options = {}, auto_update = 1) =>
    Object.fromEntries(planRollout({ auto_update }, assignments, servers, "2.0", options));
  const servers = [makeServer(1), makeServer(2), makeServer(3)];

  it("nimmt veraltete und neue Server, aber keine nach einem Rollback übersprungenen", () => {
    const assignments = [entry(1, "2.0"), entry(2, "1.0"), entry(3, "1.0", { skipped_version: "2.0" })];
    expect(plan(assignments, servers)).toEqual({ 2: "deploy" });
    expect(plan(assignments, servers, {}, 0)).toEqual({});
    expect(plan(assignments, servers, { force: true }, 0)).toEqual({ 2: "deploy", 3: "deploy" });
  });

  it("wartet auf den Testserver", () => {
    const staged = [makeServer(1, { canary: 1 }), makeServer(2), makeServer(3)];
    const others = [entry(2, "1.0"), entry(3, null)];
    expect(plan([entry(1, "1.0"), ...others], staged)).toEqual({ 1: "deploy", 2: "stage", 3: "stage" });
    expect(plan([entry(1, "2.0"), ...others], staged)).toEqual({ 2: "stage", 3: "stage" });
    expect(plan([entry(1, "2.0", { verified_version: "2.0" }), ...others], staged)).toEqual({ 2: "deploy", 3: "deploy" });
    expect(plan([entry(1, "1.0", { skipped_version: "2.0" }), ...others], staged)).toEqual({ 2: "blocked", 3: "blocked" });
  });

  it("hält das Wartungsfenster ein, auch über Mitternacht und in deutscher Zeit", () => {
    const night = makeServer(1, { window_start: "22:00", window_end: "06:00" });
    // 24.12. ist Winterzeit, Berlin liegt eine Stunde vor UTC
    expect(inWindow(night, new Date("2026-12-24T21:00:00Z"))).toBe(true);
    expect(inWindow(night, new Date("2026-12-24T20:59:00Z"))).toBe(false);
    expect(inWindow(night, new Date("2026-12-24T04:59:00Z"))).toBe(true);
    expect(inWindow(night, new Date("2026-12-24T05:00:00Z"))).toBe(false);
    expect(plan([entry(1, "1.0")], [night], { now: new Date("2026-12-24T12:00:00Z") })).toEqual({ 1: "window" });
  });
});

describe("findLoadErrors", () => {
  const demo = { plugin_name: "Demo", file_name: "Demo-2.0.jar" };
  it.each([
    "[12:00:00 ERROR]: Error occurred while enabling Demo v2.0 (Is it up to date?)",
    "[12:00:00 ERROR]: Error occurred (in the plugin loader) while enabling Demo v2.0 (Is it up to date?)",
    "[12:00:00 ERROR]: Could not load 'plugins/Demo-2.0.jar' in folder 'plugins'",
    "[12:00:00 ERROR]: Could not load plugin 'Demo-2.0.jar' in folder 'plugins'",
    "\u001b[31m[12:00:00 ERROR]: Failed to run bootstrapper for plugins/Demo-2.0.jar. This plugin will not be loaded.",
    "[12:00:00 ERROR]: Can't create plugin demo",
    "[12:00:00 ERROR]: Can't load plugin demo due to missing dependency luckperms",
    "[12:00:00 ERROR]: Unable to load plugin plugins/Demo-2.0.jar: kaputt",
  ])("erkennt %s", (line) => {
    const errors = findLoadErrors(`Start\n${line}\nDone`);
    expect(errors).toHaveLength(1);
    expect(concerns(errors[0], demo)).toBe(true);
    expect(concerns(errors[0], { plugin_name: "Dem", file_name: "Dem.jar" })).toBe(false);
  });
  it("hält normale Zeilen nicht für Fehler", () => {
    expect(findLoadErrors("[Demo] Enabling Demo v2.0\n[Demo] Could not connect to database\nDone (3.2s)!")).toEqual([]);
  });
});

it("prüft Uhrzeiten und Adressen", () => {
  expect([parseTime(""), parseTime("07:30"), parseTime("24:00"), parseTime("7:30")]).toEqual([null, "07:30", undefined, undefined]);
  expect(parseAddress("10.0.0.5:25565")).toEqual({ host: "10.0.0.5", port: 25565 });
  expect([parseAddress("10.0.0.5"), parseAddress("a:0"), parseAddress("a:70000"), parseAddress("a b:1")]).toEqual([null, null, null, null]);
});

describe("buildMatrix", () => {
  const jar = (name: string, version: string): InstalledJar => ({
    file: { name: `${name}.jar`, size: 1, is_file: true, modified_at: "" },
    meta: { name, version, kind: "bukkit" },
    sha512: "",
  });
  it("erkennt gleiche, abweichende, fehlende und doppelte Plugins", () => {
    const rows = buildMatrix([
      { id: 1, jars: [jar("Same", "1"), jar("Diff", "1"), jar("Only", "1"), jar("Twice", "1"), jar("Twice", "2")] },
      { id: 2, jars: [jar("same", "1"), jar("Diff", "2"), jar("Twice", "2")] },
    ]);
    expect(Object.fromEntries(rows.map((row) => [row.name, row.state]))).toEqual({
      Same: "same",
      Diff: "different",
      Only: "partial",
      Twice: "duplicate",
    });
  });
});

it("readPluginMeta liest Name und Version und verkraftet defekte Dateien", async () => {
  expect(await readPluginMeta(await makeJar("Demo", "1.10"))).toEqual({ name: "Demo", version: "1.10", kind: "bukkit", requires: { paper: [] } });
  expect(await readPluginMeta(Buffer.from("kein zip"))).toBeNull();
});

it("verifyGithubSignature akzeptiert nur die passende Signatur", () => {
  const signature = `sha256=${createHmac("sha256", "geheim").update("body").digest("hex")}`;
  expect(verifyGithubSignature("body", signature, "geheim")).toBe(true);
  expect(verifyGithubSignature("body2", signature, "geheim")).toBe(false);
  expect(verifyGithubSignature("body", signature, "anders")).toBe(false);
  expect(verifyGithubSignature("body", null, "geheim")).toBe(false);
  expect(verifyGithubSignature("body", "sha256=ä", "geheim")).toBe(false);
});

it("ping liest Spieler und Version aus dem Status-Ping", async () => {
  const json = Buffer.from(JSON.stringify({ version: { name: "Paper 1.21.10" }, players: { online: 7, max: 20, sample: [{ name: "Timonso" }, { name: "§aKauf VIP!" }, null] }, description: "x".repeat(200) }));
  const varInt = (value: number) => (value < 128 ? Buffer.from([value]) : Buffer.from([(value & 127) | 128, value >> 7]));
  const body = Buffer.concat([varInt(0), varInt(json.length), json]);
  const response = Buffer.concat([varInt(body.length), body]);
  const server = createServer((socket) => {
    socket.on("error", () => undefined);
    socket.once("data", () => {
      // Absichtlich in zwei Teilen, TCP garantiert keine Paketgrenzen
      socket.write(response.subarray(0, 50));
      setTimeout(() => socket.write(response.subarray(50)), 10);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  expect(await ping({ host: "127.0.0.1", port })).toEqual({ online: 7, max: 20, version: "Paper 1.21.10", names: ["Timonso"] });
  server.close();
  await expect(ping({ host: "127.0.0.1", port })).rejects.toThrow();
});

it("mapLimit hält Grenze und Reihenfolge ein", async () => {
  let running = 0;
  let peak = 0;
  const result = await mapLimit([5, 1, 3, 2], 2, async (ms) => {
    peak = Math.max(peak, ++running);
    await new Promise((resolve) => setTimeout(resolve, ms));
    running--;
    return ms * 2;
  });
  expect(result).toEqual([10, 2, 6, 4]);
  expect(peak).toBe(2);
});

it("buildUpdateEmbeds entschärft fremde Texte und bleibt in den Discord-Grenzen", () => {
  const failures = Array.from({ length: 30 }, (_, index) => ({ name: `P${index}`, error: `@everyone **x** ${"y".repeat(5000)}` }));
  const [embed] = buildUpdateEmbeds({ updated: [], failures, results: [] });
  expect(embed.fields!.length).toBeLessThanOrEqual(25);
  expect(embed.fields![0].value).not.toContain("@everyone");
  expect(JSON.stringify(embed).length).toBeLessThan(6000);
  expect(buildUpdateEmbeds({ updated: [], failures: [], results: [] })).toEqual([]);
});

describe("parseVersionHistory", () => {
  const read = (currentVersion: unknown) => parseVersionHistory(JSON.stringify({ oldVersion: "x", currentVersion }));
  it.each([
    ["1.21.10-130-ver/1.21.10@8043efd (MC: 1.21.10)", { version: "1.21.10", build: 130 }],
    ["git-Paper-196 (MC: 1.20.1)", { version: "1.20.1", build: 196 }],
    ["1.21.4-DEV-main@12d8fe0 (MC: 1.21.4)", { version: "1.21.4", build: null }],
    ["kaputt", null],
    [undefined, null],
  ])("%s", (input, expected) => expect(read(input)).toEqual(expected));
  it("verkraftet defektes JSON", () => expect(parseVersionHistory("{")).toBeNull());
});

it("javaVersion liest die Version aus dem Docker-Image", () => {
  expect(javaVersion("ghcr.io/pelican-eggs/yolks:java_21")).toBe("Java 21");
  expect(javaVersion("ghcr.io/parkervcp/yolks:java_21j9")).toBe("Java 21");
  expect(javaVersion("debian:12")).toBeNull();
});

it.each([
  [30_000, "unter 1 Min."],
  [5 * 60_000, "5 Min."],
  [3_600_000, "1 Std."],
  [90 * 60_000, "1 Std. 30 Min."],
  [26 * 3_600_000, "1 Tag 2 Std."],
])("formatDuration %i", (ms, expected) => expect(formatDuration(ms)).toBe(expected));

it.each([
  [0, "0 B"],
  [1023, "1.023 B"],
  [1536, "1,5 KB"],
  [6 * 1024 ** 3, "6 GB"],
])("formatBytes %i", (bytes, expected) => expect(formatBytes(bytes)).toBe(expected));

describe("inspectPlugins", () => {
  const jar = (name: string | null, version: string | null, file = `${name}.jar`) => ({
    file: { name: file, size: 1, is_file: true, modified_at: "" },
    meta: name === null ? null : { name, version, kind: "paper" as const },
    sha512: "",
  });
  const watch = (name: string, installed: string | null, latest: string | null) =>
    ({ plugin: { id: 1, name, ref: name, latest_version: latest }, entry: { installed_version: installed } }) as never;

  it("stellt Probleme nach vorn und erkennt jeden Stand", () => {
    const list = inspectPlugins(
      [jar("Alt", "1"), jar("Neu", "2"), jar("Frei", "1"), jar("Kaputt", "1"), jar("Twin", "1", "a.jar"), jar("twin", "2", "b.jar"), jar(null, null, "lib.jar")],
      [watch("alt", "1", "2"), watch("Neu", "2", "2"), watch("Fehlt", null, "1")],
      findLoadErrors("[12:00:00 ERROR]: Error occurred while enabling Kaputt v1 (Is it up to date?)"),
    );
    expect(list.map((info) => [info.name, info.state])).toEqual([
      ["Kaputt", "failed"],
      ["twin", "duplicate"],
      ["Twin", "duplicate"],
      ["lib.jar", "unreadable"],
      ["Alt", "update"],
      ["Fehlt", "missing"],
      ["Frei", "unwatched"],
      ["Neu", "current"],
    ]);
    expect(list.filter(needsAttention)).toHaveLength(5);
    expect(list[0].detail).toBe("Error occurred while enabling Kaputt v1 (Is it up to date?)");
  });
});

it.each([
  [0, [0, 1, 2, 3]],
  [1, [0, 1, 2, 3]],
  [4, [0, 1, 2, 3, 4]],
  [10, [0, 3, 6, 9, 12]],
  [13, [0, 5, 10, 15]],
  [120, [0, 30, 60, 90, 120]],
])("axisTicks %i", (max, expected) => expect(axisTicks(max)).toEqual(expected));
