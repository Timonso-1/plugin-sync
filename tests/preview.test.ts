import { describe, expect, it } from "vitest";
import type { InstalledJar } from "@/lib/inventory";
import { readPluginMeta, type PluginMeta } from "@/lib/jar";
import { isJarSummaries, isNewer, parseSoftware, previewUpload, type JarSummary } from "@/lib/precheck";
import { makeZip } from "./helpers/jar";

const read = async (files: Record<string, string>) => (await readPluginMeta(await makeZip(files)))!;

describe("Beschreibung einer JAR", () => {
  it("liest Pflicht-Abhängigkeiten aus plugin.yml", async () => {
    const meta = await read({ "plugin.yml": "name: A\nversion: 1\napi-version: 1.20\ndepend: [Vault, WorldEdit]\nsoftdepend: [PlaceholderAPI]\nprovides: [OldA]" });
    expect(meta).toEqual({ name: "A", version: "1", kind: "bukkit", requires: { paper: ["Vault", "WorldEdit"] }, provides: ["OldA"], apiVersion: "1.20" });
  });

  it("beachtet required: false in paper-plugin.yml", async () => {
    const meta = await read({
      "plugin.yml": "name: Falsch\nversion: 1",
      "paper-plugin.yml":
        "name: A\nversion: '1'\napi-version: '1.21'\ndependencies:\n  bootstrap:\n    Boot:\n  server:\n    Vault:\n      load: BEFORE\n    Extra:\n      required: false\n    Boot:\n      required: true",
    });
    expect(meta).toMatchObject({ name: "A", kind: "paper", requires: { paper: ["Boot", "Vault"] }, apiVersion: "1.21" });
  });

  it("erkennt JARs für beide Plattformen", async () => {
    const velocity = JSON.stringify({ id: "a", version: "1", dependencies: [{ id: "b" }, { id: "c", optional: true }] });
    expect(await read({ "velocity-plugin.json": velocity })).toEqual({ name: "a", version: "1", kind: "velocity", requires: { velocity: ["b"] } });
    expect(await read({ "velocity-plugin.json": velocity, "plugin.yml": "name: A-Paper\nversion: 1" })).toMatchObject({
      name: "A-Paper",
      kind: "bukkit",
      requires: { paper: [], velocity: ["b"] },
      provides: ["a"],
    });
  });

  it("verkraftet unsinnige Angaben", async () => {
    expect((await read({ "plugin.yml": "name: A\nversion: 1\ndepend: Vault\nprovides: {a: 1}\napi-version: [1]" })).requires).toEqual({ paper: ["Vault"] });
    expect((await read({ "paper-plugin.yml": "name: A\nversion: 1\ndependencies: [Vault]" })).requires).toEqual({ paper: [] });
    expect(await readPluginMeta(await makeZip({ "velocity-plugin.json": "null" }))).toBeNull();
  });
});

describe("Vorschau", () => {
  const jar = (name: string, changes: Partial<PluginMeta> = {}, size = 10): JarSummary => ({
    meta: { name, version: "2.0", kind: "bukkit", requires: { paper: [] }, ...changes },
    fileName: `${name}.jar`,
    size,
  });
  const installed = (name: string, version = "1.0", changes: Partial<PluginMeta> = {}, size = 10): InstalledJar => ({
    file: { name: `${name}-alt.jar`, size, is_file: true, modified_at: "" },
    meta: { name, version, kind: "bukkit", requires: { paper: [] }, ...changes },
    sha512: "",
  });
  const warnings = (jars: JarSummary[], on: InstalledJar[], software: string | null = "Paper 1.21.10") =>
    previewUpload(jars, on, software).map((item) => item.warnings);

  it("unterscheidet neu, ersetzt und schon installiert", () => {
    const items = previewUpload([jar("Neu"), jar("Alt"), jar("Gleich")], [installed("alt"), installed("Gleich", "2.0")], null);
    expect(items.map(({ from, to, same }) => [from, to, same])).toEqual([[[], "2.0", false], [["1.0"], "2.0", false], [["2.0"], "2.0", true]]);
  });

  it("erkennt einen neuen Build mit gleicher Version und Größe am Inhalt", () => {
    const [before, after] = ["a".repeat(128), "b".repeat(128)];
    const on = [{ ...installed("Gleich", "2.0"), sha512: before }];
    const same = (sha512?: string) => previewUpload([{ ...jar("Gleich"), sha512 }], on, null)[0].same;
    expect([same(before), same(after), same()]).toEqual([true, false, true]);
    expect(isJarSummaries([{ ...jar("Gleich"), sha512: "kein Hash" }])).toBe(false);
  });

  it("meldet fehlende Abhängigkeiten, auch wenn die Plattform unbekannt ist", () => {
    const needs = jar("A", { requires: { paper: ["Vault", "Core"] } });
    expect(warnings([needs], [])).toEqual([["Braucht Vault, Core, liegt aber nicht auf dem Server"]]);
    expect(warnings([needs], [installed("vault"), installed("X", "1", { provides: ["Core"] })], null)).toEqual([[]]);
    // Kommt im selben Upload mit
    expect(warnings([needs, jar("Vault"), jar("Core")], [])).toEqual([[], [], []]);
  });

  it("vergleicht die Minecraft-Version", () => {
    expect(warnings([jar("A", { apiVersion: "1.21" }), jar("B", { apiVersion: "1.21.11" })], [])).toEqual([
      [],
      ["Braucht mindestens Minecraft 1.21.11, hier läuft 1.21.10"],
    ]);
    expect(warnings([jar("B", { apiVersion: "26.1" })], [], null)).toEqual([[]]);
    expect([isNewer("1.21.2", "1.21.10"), isNewer("26.1", "1.21.10"), isNewer("1.21", "1.21"), isNewer("none", "1.21")]).toEqual([false, true, false, false]);
  });

  it("meldet die falsche Plattform", () => {
    const proxy = jar("P", { kind: "velocity", requires: { velocity: ["fehlt"] } });
    expect(warnings([proxy, jar("Q")], [], "Velocity 3.4.0")).toEqual([["Braucht fehlt, liegt aber nicht auf dem Server"], ["Ist für Paper, hier läuft Velocity"]]);
    expect(warnings([proxy], [])).toEqual([["Ist für Velocity, hier läuft Paper"]]);
  });

  it("meldet belegte Dateinamen", () => {
    const other = installed("Anderes");
    other.file.name = "A.jar";
    expect(warnings([jar("A")], [other])[0][0]).toContain("gehört dort schon zu Anderes");
  });

  it("liest nur bekannte Software", () => {
    expect(["Paper 1.21.10", "Purpur 1.21", "Velocity 3.4.0", "Mein Server 1.8", "Paper", null].map(parseSoftware)).toEqual([
      { platform: "paper", minecraft: "1.21.10" },
      { platform: "paper", minecraft: "1.21" },
      { platform: "velocity", minecraft: null },
      null,
      { platform: "paper", minecraft: null },
      null,
    ]);
  });

  it("lehnt unsinnige Angaben aus dem Browser ab", () => {
    expect(isJarSummaries([jar("A", { provides: ["B"], apiVersion: "1.21" })])).toBe(true);
    for (const value of [null, [], [null], [{}], [{ ...jar("A"), size: "1" }], [jar("A", { requires: undefined })], [jar("A", { provides: [1] as never })], [jar("x".repeat(300))], Array(101).fill(jar("A"))]) {
      expect(isJarSummaries(value)).toBe(false);
    }
  });
});
