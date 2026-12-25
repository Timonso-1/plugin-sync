import mysql from "mysql2/promise";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { parseAnsi } from "@/lib/ansi";
import { findSyntaxError, isConfigFile, safePath } from "@/lib/configs";
import { diffLines } from "@/lib/diff";
import { FakePelican } from "./helpers/fake-pelican";

const databaseUrl = process.env.TEST_DATABASE_URL;
const session = vi.hoisted(() => {
  process.env.ALLOWED_USERS = "github:1";
  if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  return { id: "github:1", name: "Timonso" };
});
vi.mock("@/auth", () => ({ auth: async () => ({ user: session }) }));

const actions = await import("@/app/server-actions");

/** So schickt der Editor den Inhalt. */
function upload(content: string): FormData {
  const form = new FormData();
  form.set("content", new Blob([content]));
  return form;
}
const { GET: stream } = await import("@/app/api/servers/[id]/console/route");
const db = await import("@/lib/db");
const { listAudit } = await import("@/lib/audit");
const { listConfigs, readConfig } = await import("@/lib/configs");

describe("Pfade und Dateien", () => {
  it("lässt keinen Weg aus dem Plugin-Ordner", () => {
    expect(["", "A", "A/b.yml", "A B/ü.yml", "a..b/c.yml"].map(safePath)).toEqual(["", "A", "A/b.yml", "A B/ü.yml", "a..b/c.yml"]);
    for (const path of ["..", "../server.properties", "A/../../x.yml", "/etc/passwd", "A//b", "A/", "./a", "A\\..\\b", "a\0.yml", "a\nb.yml", ".pluginsync-backups/x.yml", "x".repeat(401), null, 1, ["A"]]) {
      expect(safePath(path)).toBeNull();
    }
  });

  it("öffnet nur Textformate", () => {
    expect(["a.yml", "A/B.YAML", "a.properties"].every(isConfigFile)).toBe(true);
    expect(["a.jar", "a.db", "yml", "a.yml/b", "a.yml.gz"].some(isConfigFile)).toBe(false);
  });

  it("findet Schreibfehler", () => {
    expect(findSyntaxError("a.yml", "a: 1\nb:\n  - 2")).toBeNull();
    expect(findSyntaxError("a.yml", "a: 1\n  b: 2")).toMatch(/line 1|line 2/);
    expect(findSyntaxError("a.json", "{a}")).not.toBeNull();
    expect(findSyntaxError("a.txt", "{a: [")).toBeNull();
  });
});

describe("Unterschiede", () => {
  const short = (before: string, after: string) => diffLines(before, after).map((line) => `${line.type[0]}${line.line ?? ""}:${line.text}`);
  it("zeigt nur geänderte Zeilen mit etwas Umgebung", () => {
    expect(short("a\nb\nc", "a\nb\nc")).toEqual([]);
    expect(short("a\nb\nc", "a\nx\nc")).toEqual(["s1:a", "r2:b", "a2:x", "s3:c"]);
    expect(short("a\nc", "a\nb\nc")).toEqual(["s1:a", "a2:b", "s3:c"]);
    const lines = Array.from({ length: 20 }, (_, index) => String(index + 1));
    expect(short(lines.join("\n"), lines.with(9, "x").join("\n"))).toEqual(["g:", "s7:7", "s8:8", "s9:9", "r10:10", "a10:x", "s11:11", "s12:12", "s13:13", "g:"]);
  });

  it("lässt sich aus dem Ergebnis wieder zusammensetzen und bleibt schnell", () => {
    const old = Array.from({ length: 6000 }, (_, index) => `alt ${index}`).join("\n");
    const next = Array.from({ length: 6000 }, (_, index) => `neu ${index}`).join("\n");
    const started = performance.now();
    const lines = diffLines(old, next);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(lines.filter((line) => line.type === "removed")).toHaveLength(6000);
    expect(lines.filter((line) => line.type === "added")).toHaveLength(6000);
  });
});

it("parseAnsi übernimmt Farben und wirft den Rest weg", () => {
  expect(parseAnsi("a\u001b[31mb\u001b[0mc")).toEqual([{ text: "a" }, { text: "b", color: "#f87171" }, { text: "c" }]);
  expect(parseAnsi("\u001b[38;2;1;2;3;1mx\u001b[K\u001b[?25l\r")).toEqual([{ text: "x", color: "rgb(1 2 3)", bold: true }]);
  expect(parseAnsi("\u001b]0;Titel\u0007<b>x</b>\u001b[48;5;4m!")).toEqual([{ text: "<b>x</b>" }, { text: "!" }]);
});

describe.skipIf(!databaseUrl)("Konsole und Configs", () => {
  const pelican = new FakePelican();
  let raw: mysql.Connection;
  let one: number;
  let two: number;
  const put = (id: string, file: string, content: string | Buffer) => {
    pelican.servers.get(id)!.directories.add("/plugins/Demo");
    pelican.put(id, `/plugins/${file}`, Buffer.from(content));
  };
  const read = (file: string) => pelican.servers.get("s1")!.files.get(file)!.data.toString();
  const server = async () => (await db.getServer(one))!;
  const open = async (file: string) => readConfig(await server(), file);
  const backups = () => pelican.names("s1", "/.pluginsync-backups");

  beforeAll(async () => {
    raw = await mysql.createConnection({ uri: databaseUrl! });
    await db.ping();
    await pelican.start();
    process.env.PELICAN_URL = pelican.url;
    process.env.PELICAN_API_KEY = "test-key";
  });
  afterAll(async () => {
    await pelican.stop();
    await raw.end();
  });
  beforeEach(async () => {
    for (const table of ["config_backups", "audit_log", "access_grants", "servers"]) await raw.query(`DELETE FROM ${table}`);
    pelican.servers.clear();
    pelican.failNext = [];
    pelican.consoleTokens = [];
    for (const id of ["s1", "s2"]) {
      pelican.addServer(id);
      await db.addServer(id, id, "/plugins");
    }
    [one, two] = (await db.listServers()).map((entry) => entry.id);
  });

  describe("Konsole", () => {
    const connect = async () => {
      const abort = new AbortController();
      const response = await stream(new Request("http://x/", { signal: abort.signal }), { params: Promise.resolve({ id: String(one) }) });
      let text = "";
      const finished = (async () => {
        const decoder = new TextDecoder();
        for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) text += decoder.decode(chunk);
      })().catch(() => undefined);
      return { abort, finished, text: () => text };
    };

    it("zeigt Status und Log, verlängert das Token und beendet die Verbindung", async () => {
      const { abort, text } = await connect();
      await vi.waitFor(() => expect(text()).toContain("Achtung"));
      expect(text()).toContain('{"type":"state","state":"running"}');
      expect(text()).not.toContain("token-");

      const [socket] = pelican.servers.get("s1")!.sockets;
      socket.send({ event: "token expiring" });
      await vi.waitFor(() => expect(pelican.consoleTokens).toHaveLength(2));
      expect(await actions.sendConsoleCommand(one, " /list ")).toEqual({});
      await vi.waitFor(() => expect(text()).toContain("Ergebnis von list"));
      // Das Log kommt nach der Verlängerung nicht noch einmal
      expect(text().split("Achtung")).toHaveLength(2);

      abort.abort();
      await vi.waitFor(() => expect(socket.closed).toBe(true));
    });

    it("erklärt eine Ablehnung durch Wings", async () => {
      process.env.PELICAN_URL = `${pelican.url}/`;
      const ok = await connect();
      await vi.waitFor(() => expect(ok.text()).toContain("running"));
      ok.abort.abort();
      process.env.PELICAN_URL = pelican.url.replace("127.0.0.1", "localhost");
      const { finished, text } = await connect();
      await finished;
      expect(text()).toContain("allowed_origins");
      process.env.PELICAN_URL = pelican.url;
    });

    it("protokolliert Befehle und lehnt mehrzeilige ab", async () => {
      expect(await actions.sendConsoleCommand(one, "say hi\nop Boese")).toHaveProperty("error");
      expect(await actions.sendConsoleCommand(one, "  ")).toHaveProperty("error");
      expect(await actions.sendConsoleCommand(one, "x".repeat(501))).toHaveProperty("error");
      expect(pelican.servers.get("s1")!.commands).toEqual([]);
      await actions.sendConsoleCommand(one, "say hi");
      expect(pelican.servers.get("s1")!.commands).toEqual(["say hi"]);
      expect((await listAudit(5)).map((row) => row.target)).toEqual(["say hi auf s1"]);
      pelican.servers.get("s1")!.state = "offline";
      expect(await actions.sendConsoleCommand(one, "list")).toEqual({ error: "Der Server ist nicht gestartet." });
    });
  });

  describe("Configs", () => {
    it("listet Ordner und Textdateien", async () => {
      put("s1", "Demo.jar", "x");
      put("s1", "Demo/config.yml", "a: 1");
      put("s1", "Demo/daten.db", "x");
      put("s1", ".versteckt.yml", "x");
      expect((await listConfigs(await server(), "")).map((entry) => entry.path)).toEqual(["Demo"]);
      expect((await listConfigs(await server(), "Demo")).map((entry) => entry.path)).toEqual(["Demo/config.yml"]);
    });

    it("behält eine Markierung (BOM) am Dateianfang", async () => {
      put("s1", "Demo/config.yml", "\uFEFFa: 1\n");
      const file = await open("Demo/config.yml");
      await actions.saveConfigFile(one, "Demo/config.yml", upload(file.content.replace("1", "2")), file.hash, false);
      expect(read("/plugins/Demo/config.yml")).toBe("\uFEFFa: 2\n");
    });

    it("sichert vor dem Speichern und behält Windows-Zeilenenden", async () => {
      put("s1", "Demo/config.yml", "a: 1\r\nb: ü\r\n");
      const file = await open("Demo/config.yml");
      expect(file.content).toBe("a: 1\nb: ü\n");
      const saved = await actions.saveConfigFile(one, "Demo/config.yml", upload("a: 2\nb: ü\n"), file.hash, false);
      expect(saved).toMatchObject({ content: "a: 2\nb: ü\n", hash: (await open("Demo/config.yml")).hash });
      expect(read("/plugins/Demo/config.yml")).toBe("a: 2\r\nb: ü\r\n");
      expect(backups()).toHaveLength(1);
      const [backup] = await db.listConfigBackups(one, "Demo/config.yml");
      expect(backup).toMatchObject({ actor_name: "Timonso" });
      expect(await actions.loadConfigBackup(backup.id)).toEqual({ content: "a: 1\nb: ü\n" });
      expect((await listAudit(5)).map((row) => row.target)).toEqual(["Demo/config.yml auf s1"]);
    });

    it("überschreibt keine fremde Änderung", async () => {
      put("s1", "Demo/config.yml", "a: 1");
      const { hash } = await open("Demo/config.yml");
      put("s1", "Demo/config.yml", "a: 5");
      expect(await actions.saveConfigFile(one, "Demo/config.yml", upload("a: 2"), hash, false)).toMatchObject({ conflict: true });
      expect(read("/plugins/Demo/config.yml")).toBe("a: 5");
      expect(backups()).toEqual([]);
    });

    it("warnt vor Schreibfehlern, lässt sich aber überstimmen", async () => {
      put("s1", "Demo/config.yml", "a: 1");
      const { hash } = await open("Demo/config.yml");
      expect(await actions.saveConfigFile(one, "Demo/config.yml", upload("a: ["), hash, false)).toHaveProperty("invalid");
      expect(read("/plugins/Demo/config.yml")).toBe("a: 1");
      expect(await actions.saveConfigFile(one, "Demo/config.yml", upload("a: ["), hash, true)).toHaveProperty("hash");
      expect(read("/plugins/Demo/config.yml")).toBe("a: [");
    });

    it("stellt die alte Fassung wieder her, wenn das Schreiben scheitert", async () => {
      put("s1", "Demo/config.yml", "a: 1");
      const { hash } = await open("Demo/config.yml");
      // Zuerst scheitert schon die Sicherung
      pelican.failNext = ["write"];
      expect(await actions.saveConfigFile(one, "Demo/config.yml", upload("a: 2"), hash, false)).toHaveProperty("error");
      expect(read("/plugins/Demo/config.yml")).toBe("a: 1");

      const { saveConfig } = await import("@/lib/configs");
      const original = pelican.put.bind(pelican);
      const spy = vi.spyOn(pelican, "put").mockImplementation((id, file, data) => {
        // Der erste Versuch, die neue Fassung zu schreiben, kommt nur halb an
        original(id, file, data.toString() === "a: 2" ? Buffer.from("a") : data);
      });
      await expect(saveConfig(await server(), "Demo/config.yml", "a: 2", hash, "T")).rejects.toThrow("die alte Fassung ist wieder da");
      expect(read("/plugins/Demo/config.yml")).toBe("a: 1");
      spy.mockRestore();
    });

    it("behält zehn Fassungen", async () => {
      put("s1", "Demo/config.yml", "a: 0");
      let { hash } = await open("Demo/config.yml");
      for (let index = 1; index <= 12; index++) {
        const saved = await actions.saveConfigFile(one, "Demo/config.yml", upload(`a: ${index}`), hash, false);
        if (!("hash" in saved)) throw new Error(JSON.stringify(saved));
        hash = saved.hash;
      }
      expect(await db.listConfigBackups(one, "Demo/config.yml")).toHaveLength(10);
      expect(backups()).toHaveLength(10);
      expect(await db.listConfigBackups(one, "demo/config.yml")).toHaveLength(0);
    });

    it("öffnet nichts, was beim Speichern kaputtginge", async () => {
      put("s1", "Demo/latin.yml", Buffer.from([0x61, 0x3a, 0xfc]));
      put("s1", "Demo/gross.yml", "x".repeat(1024 * 1024 + 1));
      await expect(open("Demo/latin.yml")).rejects.toThrow("UTF-8");
      await expect(open("Demo/gross.yml")).rejects.toThrow("zu groß");
      await expect(open("Demo/fehlt.yml")).rejects.toThrow("gibt es nicht");
      expect(await actions.saveConfigFile(one, "../server.properties", upload("x"), "x", true)).toEqual({ error: "Ungültiger Pfad." });
    });

    it("vergleicht mit den anderen Servern", async () => {
      put("s1", "Demo/config.yml", "a: 1");
      put("s2", "Demo/config.yml", "a: 2");
      expect(await actions.compareConfig(one, "Demo/config.yml")).toEqual([{ id: two, name: "s2", content: "a: 2" }]);
      expect(await actions.compareConfig(two, "Demo/anders.yml")).toEqual([{ id: one, name: "s1", error: "Diese Datei gibt es nicht mehr." }]);
    });
  });
});
