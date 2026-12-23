import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { AssignmentRow } from "@/lib/db";
import type { InstalledJar } from "@/lib/inventory";
import { readPluginMeta } from "@/lib/jar";
import { withLock } from "@/lib/lock";
import { buildMatrix } from "@/lib/matrix";
import { buildUpdateEmbeds } from "@/lib/notify";
import { pendingServerIds } from "@/lib/updater";
import { mapLimit, parseSourceRef, safeJarName } from "@/lib/util";
import { verifyGithubSignature } from "@/lib/webhook";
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
  ] as const)("%s: %s -> %s", (source, input, expected) => expect(parseSourceRef(source, input)).toBe(expected));
});

describe("pendingServerIds", () => {
  const entry = (server_id: number, installed: string | null, skipped: string | null = null): AssignmentRow => ({
    plugin_id: 1,
    server_id,
    installed_version: installed,
    skipped_version: skipped,
  });
  const assignments = [entry(1, "2.0"), entry(2, "1.0"), entry(3, null), entry(4, "1.0", "2.0")];

  it("nimmt veraltete und neu zugeordnete Server, aber keine übersprungenen", () => {
    expect(pendingServerIds({ auto_update: 1 }, assignments, "2.0")).toEqual([2, 3]);
  });
  it("macht ohne Auto-Update nichts", () => {
    expect(pendingServerIds({ auto_update: 0 }, assignments, "2.0")).toEqual([]);
  });
  it("ignoriert bei force Auto-Update und Überspringen", () => {
    expect(pendingServerIds({ auto_update: 0 }, assignments, "2.0", true)).toEqual([2, 3, 4]);
  });
});

describe("buildMatrix", () => {
  const jar = (name: string, version: string): InstalledJar => ({
    file: { name: `${name}.jar`, size: 1, is_file: true, modified_at: "" },
    meta: { name, version, kind: "bukkit" },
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
  expect(await readPluginMeta(await makeJar("Demo", "1.10"))).toEqual({ name: "Demo", version: "1.10", kind: "bukkit" });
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

it("withLock arbeitet pro Schlüssel nacheinander, auch nach einem Fehler", async () => {
  const log: string[] = [];
  const job = (name: string, fail = false) => async () => {
    log.push(`${name} start`);
    await new Promise((resolve) => setTimeout(resolve, 5));
    log.push(`${name} ende`);
    if (fail) throw new Error(name);
  };
  await Promise.allSettled([withLock("k", job("a", true)), withLock("k", job("b"))]);
  expect(log).toEqual(["a start", "a ende", "b start", "b ende"]);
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
