import mysql from "mysql2/promise";
import { createHash } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { audit, countAudit, listAudit, pruneAudit } from "@/lib/audit";
import * as db from "@/lib/db";
import { BACKUP_DIR, deployToServers, removeFromServers, rollback, type JarPackage } from "@/lib/deploy";
import { readInstalled } from "@/lib/inventory";
import { readPluginMeta } from "@/lib/jar";
import { adopt, findSuggestions } from "@/lib/detect";
import { claimJob, enqueue, getJob, listJobLogs, listJobs, recoverJobs } from "@/lib/jobs";
import { withLock } from "@/lib/lock";
import { runStartCheck } from "@/lib/start-check";
import { timing } from "@/lib/timing";
import { runUpdateCheck } from "@/lib/updater";
import { Runner } from "@/worker/runner";
import { FakePelican } from "./helpers/fake-pelican";
import { makeJar, makeZip } from "./helpers/jar";

// Braucht eine leere MySQL- oder MariaDB-Datenbank. Die Tabellen darin werden gelöscht!
const databaseUrl = process.env.TEST_DATABASE_URL;

const TABLES = ["access_grants", "access_role_members", "access_roles", "access_users", "audit_log", "pr_servers", "server_software", "job_logs", "jobs", "start_checks", "settings", "jar_cache", "config_backups", "backups", "deployments", "plugin_servers", "plugins", "servers"];

/** Schema der ersten Version, damit die Migration bestehender Installationen mitgetestet wird. */
const LEGACY = [
  `CREATE TABLE servers (id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, name VARCHAR(191) NOT NULL,
     pelican_id VARCHAR(64) NOT NULL, plugin_dir VARCHAR(255) NOT NULL DEFAULT '/plugins',
     UNIQUE KEY servers_pelican_id_unique (pelican_id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `INSERT INTO servers (name, pelican_id) VALUES ('Altbestand', 'alt')`,
];

describe.skipIf(!databaseUrl)("Deploy, Rollback und Updates", () => {
  const pelican = new FakePelican();
  const realFetch = globalThis.fetch;
  let release: { version: string; data: Buffer; sha512?: string };
  let discord: { embeds: { title: string }[] }[];
  let raw: mysql.Connection;

  const pack = async (name: string, version: string, fileName = `${name}-${version}.jar`, padding = 0): Promise<JarPackage> => {
    const data = await makeJar(name, version, padding);
    return { meta: (await readPluginMeta(data))!, fileName, data };
  };
  const server = async (name = "Test1") => (await db.listServers()).find((entry) => entry.name === name)!;
  const patch = async (name: string, changes: Partial<db.ServerSettings>) => {
    const row = await server(name);
    await db.updateServer(row.id, {
      ...row,
      auto_restart: Boolean(row.auto_restart),
      start_check: Boolean(row.start_check),
      canary: Boolean(row.canary),
      only_empty: Boolean(row.only_empty),
      ...changes,
    });
  };
  const quiet = { log: async () => undefined, checkpoint: () => undefined };
  /** Führt aus, was der Worker nach einem Neustart tun würde. */
  const check = async (name = "Test1") => runStartCheck((await server(name)).id, quiet);
  const manual = { restart: true, trigger: "manual" } as const;

  beforeAll(async () => {
    raw = await mysql.createConnection({ uri: databaseUrl! });
    for (const table of TABLES) await raw.query(`DROP TABLE IF EXISTS ${table}`);
    for (const statement of LEGACY) await raw.query(statement);
    process.env.DATABASE_URL = databaseUrl;
    process.env.PELICAN_API_KEY = "test-key";
    process.env.DISCORD_WEBHOOK_URL = "https://discord.test/hook";
    Object.assign(timing, { pollMs: 5, settleMs: 0, offlineGraceMs: 30 });
    await pelican.start();
    process.env.PELICAN_URL = pelican.url;

    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("https://discord.test/")) {
        discord.push(JSON.parse(String(init?.body)));
        return new Response(null, { status: 204 });
      }
      if (url === "https://api.modrinth.com/v2/version_files") {
        const { hashes } = JSON.parse(String(init?.body)) as { hashes: string[] };
        const demo = createHash("sha512").update(await makeJar("Demo", "1.0")).digest("hex");
        return Response.json(
          hashes.includes(demo) ? { [demo]: { project_id: "P1", version_number: "1.0", loaders: ["paper", "spigot"] } } : {},
        );
      }
      if (url.startsWith("https://api.modrinth.com/v2/projects?")) {
        return Response.json([{ id: "P1", slug: "demo", title: "Demo" }]);
      }
      if (url.startsWith("https://hangar.papermc.io/api/v1/")) {
        const sha256Hash = createHash("sha256").update(release.data).digest("hex");
        const version = (name: string, createdAt: string, flags: string[]) => ({
          name,
          createdAt,
          visibility: "public",
          description: `Neu in ${name}`,
          channel: { name: flags.length ? "Snapshot" : "Release", flags },
          downloads: { PAPER: { fileInfo: { name: "Demo.jar", sha256Hash }, externalUrl: null, downloadUrl: "https://cdn.test/a.jar" } },
        });
        return Response.json({
          result: [version("3.0-SNAPSHOT", "2026-02-01", ["UNSTABLE"]), version(release.version, "2026-01-01", [])],
        });
      }
      if (url.startsWith("https://api.modrinth.com/")) {
        const sha512 = release.sha512 ?? createHash("sha512").update(release.data).digest("hex");
        return Response.json([
          {
            version_number: release.version,
            version_type: "release",
            date_published: "2026-01-01",
            changelog: `Neu in ${release.version}`,
            files: [{ url: "https://cdn.test/a.jar", filename: `Demo-${release.version}.jar`, primary: true, hashes: { sha512 } }],
          },
        ]);
      }
      if (url === "https://cdn.test/a.jar") return new Response(new Uint8Array(release.data));
      return realFetch(input, init);
    });
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await pelican.stop();
    await raw.end();
  });

  beforeEach(async () => {
    await db.listServers(); // Migration anstoßen
    for (const table of TABLES) await raw.query(`DELETE FROM ${table}`);
    pelican.servers.clear();
    pelican.failNext = [];
    pelican.requests.length = 0;
    discord = [];
    for (const id of ["1", "2"]) {
      pelican.addServer(`srv${id}`, `Test${id}`);
      pelican.put(`srv${id}`, "/plugins/Demo-1.0.jar", await makeJar("Demo", "1.0"));
      await db.addServer(`Test${id}`, `srv${id}`, "/plugins");
    }
  });

  it("protokolliert, wer was ausgelöst hat, und löscht alte Einträge", async () => {
    await audit({ id: "github:1", name: "Timonso" }, "server.restart", "Test1");
    await audit({}, "deploy.upload", "x".repeat(900));
    const [upload, restart] = await listAudit(2, 0);
    expect(restart).toMatchObject({ actor: "github:1", actor_name: "Timonso", action: "server.restart", target: "Test1" });
    expect(upload.target).toHaveLength(500);

    const before = await countAudit();
    await raw.query("UPDATE audit_log SET created_at = UTC_TIMESTAMP() - INTERVAL 181 DAY WHERE id = ?", [restart.id]);
    await pruneAudit();
    expect(await countAudit()).toBe(before - 1);
  });

  it("ergänzt fehlende Spalten in einer bestehenden Datenbank", async () => {
    const [rows] = await raw.query<mysql.RowDataPacket[]>("SHOW COLUMNS FROM servers LIKE 'auto_restart'");
    expect(rows).toHaveLength(1);
  });

  it("ersetzt die alte Version, sichert sie und startet einmal neu", async () => {
    const [result] = await deployToServers([await server()], [await pack("demo", "2.0")], manual);
    expect(result.outcomes).toEqual([{ plugin: "demo", status: "success", message: undefined }]);
    expect(pelican.names("srv1", "/plugins")).toEqual(["demo-2.0.jar"]);
    expect(pelican.names("srv1", `/${BACKUP_DIR}`)).toHaveLength(1);
    expect(pelican.servers.get("srv1")!.powerSignals).toEqual(["restart"]);
  });

  it("ersetzt auch bei gleichem Dateinamen", async () => {
    const [result] = await deployToServers([await server()], [await pack("Demo", "2.0", "Demo-1.0.jar")], manual);
    expect(result.outcomes[0].status).toBe("success");
    expect((await readInstalled(await server())).map((entry) => entry.meta?.version)).toEqual(["2.0"]);
  });

  it("überspringt eine identische Version ohne Neustart", async () => {
    const [result] = await deployToServers([await server()], [await pack("Demo", "1.0")], manual);
    expect(result.outcomes[0].status).toBe("skipped");
    expect(pelican.servers.get("srv1")!.powerSignals).toEqual([]);
  });

  it("installiert eine neu gebaute JAR mit gleicher Version und Größe", async () => {
    const build = async (value: string): Promise<JarPackage> => {
      const data = await makeZip({ "plugin.yml": 'name: Demo\nversion: "1.0"\n', "value.txt": value });
      return { meta: (await readPluginMeta(data))!, fileName: "Demo-1.0.jar", data };
    };
    const [first, second] = [await build("1"), await build("2")];
    expect(second.data.length).toBe(first.data.length);
    const quietly = { restart: false, trigger: "manual" } as const;
    await deployToServers([await server()], [first], quietly);
    const [result] = await deployToServers([await server()], [second], quietly);
    expect(result.outcomes[0].status).toBe("success");
    expect(pelican.servers.get("srv1")!.files.get("/plugins/Demo-1.0.jar")!.data).toEqual(second.data);
  });

  it.each(["upload", "truncate-upload", "rename", "silent-rename"] as const)(
    "behält die alte Version, wenn %s scheitert",
    async (failure) => {
      for (const fileName of ["Demo-2.0.jar", "Demo-1.0.jar"]) {
        pelican.failNext = [failure];
        const [result] = await deployToServers([await server()], [await pack("Demo", "2.0", fileName)], manual);
        expect(result.outcomes[0].status).toBe("error");
        expect(pelican.names("srv1", "/plugins")).toEqual(["Demo-1.0.jar"]);
        expect((await readInstalled(await server()))[0].meta?.version).toBe("1.0");
        expect(pelican.servers.get("srv1")!.powerSignals).toEqual([]);
        expect(await db.listBackups()).toEqual([]);
      }
    },
  );

  it("überschreibt keine fremde JAR mit gleichem Dateinamen", async () => {
    const [result] = await deployToServers([await server()], [await pack("Anderes", "1.0", "Demo-1.0.jar")], manual);
    expect(result.outcomes[0]).toMatchObject({ status: "error", message: expect.stringContaining("Demo") });
    expect((await readInstalled(await server()))[0].meta?.name).toBe("Demo");
  });

  it("schaltet einen ausgeschalteten Server nicht ein", async () => {
    pelican.servers.get("srv1")!.state = "offline";
    const [result] = await deployToServers([await server()], [await pack("Demo", "2.0")], manual);
    expect(result).toMatchObject({ restarted: false, notice: expect.stringContaining("offline") });
    expect(pelican.servers.get("srv1")!.powerSignals).toEqual([]);
  });

  it("behält höchstens drei Backups pro Plugin", async () => {
    for (const version of ["2", "3", "4", "5", "6"]) {
      await deployToServers([await server()], [await pack("Demo", version)], manual);
      await check();
    }
    expect((await db.listBackups()).map((entry) => entry.version)).toEqual(["5", "4", "3"]);
    expect(pelican.names("srv1", `/${BACKUP_DIR}`)).toHaveLength(3);
  });

  it("lädt unveränderte JARs nicht erneut", async () => {
    await readInstalled(await server());
    pelican.requests.length = 0;
    await readInstalled(await server());
    expect(pelican.requests.filter((request) => request.includes("download"))).toEqual([]);
  });

  it("spielt ein Backup zurück und sichert dabei die aktuelle Version", async () => {
    await deployToServers([await server()], [await pack("Demo", "2.0")], manual);
    await check();
    const [backup] = await db.listBackups();
    const result = await rollback(backup.id, true);
    expect(result.outcomes[0].status).toBe("success");
    expect(pelican.names("srv1", "/plugins")).toEqual(["Demo-1.0.jar"]);
    expect((await db.listBackups()).map((entry) => entry.version)).toEqual(["2.0"]);
  });

  it("verliert bei einem gescheiterten Rollback weder Backup noch aktuelle Version", async () => {
    await deployToServers([await server()], [await pack("Demo", "2.0")], manual);
    await check();
    const [backup] = await db.listBackups();
    // Erstes Verschieben klappt, das Zurückspielen meldet Erfolg, tut aber nichts
    const original = pelican.failNext;
    const move = vi.spyOn(original, "indexOf");
    let renames = 0;
    move.mockImplementation((kind) => (kind === "silent-rename" && ++renames === 2 ? 0 : -1));
    const result = await rollback(backup.id, true);
    move.mockRestore();
    expect(result.outcomes[0].status).toBe("error");
    expect(pelican.names("srv1", "/plugins")).toEqual(["Demo-2.0.jar"]);
    expect(pelican.names("srv1", `/${BACKUP_DIR}`)).toEqual([backup.backup_name]);
    expect((await db.listBackups()).map((entry) => entry.version)).toEqual(["1.0"]);
  });

  describe("Auto-Update", () => {
    const addDemo = async (servers: string[], auto_update = true) => {
      const ids = (await db.listServers()).filter((entry) => servers.includes(entry.name)).map((entry) => entry.id);
      await db.addPlugin(
        { source: "modrinth", ref: "demo", asset_pattern: null, loaders: "paper", game_version: null, auto_update, stable_only: true },
        ids,
      );
      return (await db.listPlugins())[0].id;
    };
    beforeEach(async () => {
      release = { version: "2.0", data: await makeJar("Demo", "2.0") };
    });

    it("rollt neue Versionen aus und meldet sie einmal", async () => {
      await addDemo(["Test1", "Test2"]);
      expect(await runUpdateCheck()).toMatchObject({ updated: ["Demo"], failed: [] });
      expect(await runUpdateCheck()).toMatchObject({ updated: [], failed: [] });
      expect(discord).toHaveLength(1);
      expect((await db.dashboardStats(null)).updatesAvailable).toBe(0);
    });

    it("versorgt später zugeordnete Server auch ohne neues Release", async () => {
      const id = await addDemo(["Test1"]);
      await runUpdateCheck();
      await db.setPluginServers(id, (await db.listServers()).map((entry) => entry.id));
      await runUpdateCheck();
      expect(pelican.names("srv2", "/plugins")).toEqual(["Demo-2.0.jar"]);
      expect(pelican.servers.get("srv1")!.powerSignals).toEqual(["restart"]);
    });

    it("wiederholt nur den fehlgeschlagenen Server und meldet den Fehler nicht doppelt", async () => {
      await addDemo(["Test1", "Test2"]);
      pelican.servers.delete("srv2");
      expect(await runUpdateCheck()).toMatchObject({ updated: ["Demo"], failed: ["Demo"] });
      await runUpdateCheck();
      expect(discord).toHaveLength(1);
      expect(pelican.servers.get("srv1")!.powerSignals).toEqual(["restart"]);
      const map = new Map((await db.listAssignments()).map((entry) => [entry.server_id, entry.installed_version]));
      expect([map.get((await server("Test1")).id), map.get((await server("Test2")).id)]).toEqual(["2.0", null]);
    });

    it("zeigt Updates ohne Auto-Update nur an, bis man sie auslöst", async () => {
      const id = await addDemo(["Test1"], false);
      expect(await runUpdateCheck()).toMatchObject({ updated: [], available: ["demo"] });
      expect((await db.dashboardStats(null)).updatesAvailable).toBe(1);
      expect(await runUpdateCheck({ pluginIds: [id], force: true })).toMatchObject({ updated: ["Demo"] });
    });

    it("holt eine zurückgerollte Version nicht automatisch zurück, die nächste aber schon", async () => {
      await addDemo(["Test1"]);
      await runUpdateCheck();
      await check();
      await rollback((await db.listBackups())[0].id, false);
      expect(await runUpdateCheck()).toMatchObject({ updated: [] });
      expect(pelican.names("srv1", "/plugins")).toEqual(["Demo-1.0.jar"]);
      release = { version: "3.0", data: await makeJar("Demo", "3.0") };
      expect(await runUpdateCheck()).toMatchObject({ updated: ["Demo"] });
      expect(pelican.names("srv1", "/plugins")).toEqual(["Demo-3.0.jar"]);
    });

    it("verteilt keine Datei mit falscher Prüfsumme", async () => {
      await addDemo(["Test1"]);
      release.sha512 = "0".repeat(128);
      expect(await runUpdateCheck()).toMatchObject({ updated: [], failed: ["demo"] });
      expect(pelican.names("srv1", "/plugins")).toEqual(["Demo-1.0.jar"]);
    });

    it("startet Server mit abgeschaltetem Neustart nicht neu", async () => {
      await addDemo(["Test1"]);
      await patch("Test1", { auto_restart: false });
      await runUpdateCheck();
      expect(pelican.names("srv1", "/plugins")).toEqual(["Demo-2.0.jar"]);
      expect(pelican.servers.get("srv1")!.powerSignals).toEqual([]);
    });
  });

  describe("Startprüfung", () => {
    const failing = (line: string, state = "running") => (plugins: string[]) =>
      plugins.includes("Demo-2.0.jar") ? { state, log: line } : { state: "running", log: "Done" };
    const LOAD_ERROR = "[ERROR]: Error occurred while enabling Demo v2.0 (Is it up to date?)";
    const files = () => pelican.names("srv1", "/plugins");
    const signals = () => pelican.servers.get("srv1")!.powerSignals;

    it("bestätigt einen sauberen Start", async () => {
      const [result] = await deployToServers([await server()], [await pack("Demo", "2.0")], manual);
      expect(result.checkJob).toBe((await listJobs())[0].id);
      expect((await listJobs()).map((job) => job.type)).toEqual(["start-check"]);
      await check();
      expect(files()).toEqual(["Demo-2.0.jar"]);
      expect(await db.listStartChecks()).toEqual([]);
      expect(discord).toEqual([]);
    });

    it("setzt zurück, wenn das Plugin nicht lädt", async () => {
      pelican.servers.get("srv1")!.boot = failing(LOAD_ERROR);
      await deployToServers([await server()], [await pack("Demo", "2.0")], manual);
      await check();
      expect(files()).toEqual(["Demo-1.0.jar"]);
      expect(signals()).toEqual(["restart", "restart"]);
      expect(discord).toHaveLength(1);
      expect((await db.listDeployments({ scope: null }, 1))[0]).toMatchObject({ action: "rollback", status: "success", trigger: "auto" });
    });

    it("setzt nach einem Absturz zurück und startet den Server wieder", async () => {
      pelican.servers.get("srv1")!.boot = failing("", "offline");
      await deployToServers([await server()], [await pack("Demo", "2.0")], manual);
      await check();
      expect(files()).toEqual(["Demo-1.0.jar"]);
      expect(signals()).toEqual(["restart", "start"]);
      expect(pelican.servers.get("srv1")!.state).toBe("running");
    });

    it("entfernt ein neues Plugin, das vorher nicht da war", async () => {
      pelican.servers.get("srv1")!.boot = (plugins) => ({
        state: "running",
        log: plugins.includes("Neu.jar") ? "Could not load plugin 'Neu.jar' in folder 'plugins'" : "Done",
      });
      await deployToServers([await server()], [await pack("Neu", "1.0", "Neu.jar")], manual);
      await check();
      expect(files()).toEqual(["Demo-1.0.jar"]);
    });

    it("nimmt nur das fehlerhafte von mehreren Plugins zurück", async () => {
      pelican.servers.get("srv1")!.boot = failing(LOAD_ERROR);
      await deployToServers([await server()], [await pack("Demo", "2.0"), await pack("Gut", "1.0")], manual);
      await check();
      expect(files()).toEqual(["Demo-1.0.jar", "Gut-1.0.jar"]);
    });

    it("ignoriert Fehler anderer Plugins", async () => {
      pelican.servers.get("srv1")!.boot = failing("Error occurred while enabling Fremd v9 (Is it up to date?)");
      await deployToServers([await server()], [await pack("Demo", "2.0")], manual);
      await check();
      expect(files()).toEqual(["Demo-2.0.jar"]);
    });

    it("rollt nicht zurück, wenn das Egg nie 'läuft' meldet", async () => {
      Object.assign(pelican.servers.get("srv1")!, { state: "starting", boot: () => ({ state: "offline", log: "" }) });
      await deployToServers([await server()], [await pack("Demo", "2.0")], manual);
      await check();
      expect(files()).toEqual(["Demo-2.0.jar"]);
    });

    it("holt die Prüfung nach, wenn der Server später von Hand startet", async () => {
      const fake = pelican.servers.get("srv1")!;
      Object.assign(fake, { state: "offline", boot: failing(LOAD_ERROR) });
      await deployToServers([await server()], [await pack("Demo", "2.0")], manual);
      await check();
      expect(files()).toEqual(["Demo-2.0.jar"]);
      expect(await db.listStartChecks()).toHaveLength(1);
      Object.assign(fake, { state: "running", startedAt: Date.now() });
      pelican.put("srv1", "/logs/latest.log", Buffer.from(LOAD_ERROR));
      await check();
      expect(files()).toEqual(["Demo-1.0.jar"]);
    });

    it("lässt während der Prüfung keinen zweiten Austausch zu", async () => {
      await deployToServers([await server()], [await pack("Demo", "2.0")], manual);
      const [result] = await deployToServers([await server()], [await pack("Demo", "3.0")], manual);
      expect(result.outcomes[0]).toMatchObject({ status: "error", message: expect.stringContaining("Startprüfung") });
      expect(files()).toEqual(["Demo-2.0.jar"]);
    });
  });

  describe("Stufenweise ausrollen", () => {
    const track = async () => {
      await db.addPlugin(
        { source: "modrinth", ref: "demo", asset_pattern: null, loaders: "paper", game_version: null, auto_update: true, stable_only: true },
        (await db.listServers()).map((entry) => entry.id),
      );
    };
    beforeEach(async () => {
      release = { version: "2.0", data: await makeJar("Demo", "2.0") };
      await patch("Test1", { canary: true });
      await track();
    });

    it("erst der Testserver, nach sauberem Start die anderen", async () => {
      await runUpdateCheck();
      expect(pelican.names("srv1", "/plugins")).toEqual(["Demo-2.0.jar"]);
      expect(pelican.names("srv2", "/plugins")).toEqual(["Demo-1.0.jar"]);
      await runUpdateCheck();
      expect(pelican.names("srv2", "/plugins")).toEqual(["Demo-1.0.jar"]);
      await check();
      expect((await listJobs()).some((job) => job.type === "update-check")).toBe(true);
      await runUpdateCheck();
      expect(pelican.names("srv2", "/plugins")).toEqual(["Demo-2.0.jar"]);
    });

    it("hält an, wenn der Testserver zurückgesetzt wurde, und macht mit der nächsten Version weiter", async () => {
      pelican.servers.get("srv1")!.boot = (plugins) => ({
        state: "running",
        log: plugins.includes("Demo-2.0.jar") ? "Error occurred while enabling Demo v2.0 (Is it up to date?)" : "Done",
      });
      await runUpdateCheck();
      await check();
      await runUpdateCheck();
      expect(pelican.names("srv1", "/plugins")).toEqual(["Demo-1.0.jar"]);
      expect(pelican.names("srv2", "/plugins")).toEqual(["Demo-1.0.jar"]);
      release = { version: "3.0", data: await makeJar("Demo", "3.0") };
      await runUpdateCheck();
      await check();
      await runUpdateCheck();
      expect(pelican.names("srv2", "/plugins")).toEqual(["Demo-3.0.jar"]);
    });

    it("aktualisiert nicht, wenn die Spielerzahl unbekannt ist", async () => {
      await patch("Test1", { only_empty: true, ping_address: "127.0.0.1:1" });
      expect(await runUpdateCheck()).toMatchObject({ updated: [], available: ["demo"] });
      expect(pelican.names("srv1", "/plugins")).toEqual(["Demo-1.0.jar"]);
    });
  });

  it("entfernt ein Plugin, sichert es und installiert es nicht wieder", async () => {
    const id = await db.addPlugin(
      { source: "hangar", ref: "demo", asset_pattern: null, loaders: "paper", game_version: null, auto_update: true, stable_only: true },
      (await db.listServers()).map((entry) => entry.id),
    );
    release = { version: "2.0", data: await makeJar("Demo", "2.0") };
    await runUpdateCheck();
    await check("Test1");
    await check("Test2");
    expect((await db.listPlugins())[0]).toMatchObject({ latest_version: "2.0", latest_changelog: "Neu in 2.0" });

    const [result] = await removeFromServers([await server()], "demo");
    expect(result).toMatchObject({ outcomes: [{ status: "success" }], restarted: true });
    expect(pelican.names("srv1", "/plugins")).toEqual([]);
    expect((await db.listAssignments()).map((entry) => entry.plugin_id)).toEqual([id]);
    await runUpdateCheck();
    expect(pelican.names("srv1", "/plugins")).toEqual([]);
    const [backup] = await db.listBackups((await server()).id);
    await rollback(backup.id, false);
    expect(pelican.names("srv1", "/plugins")).toEqual(["Demo.jar"]);
  });

  it("erkennt installierte Plugins auf Modrinth und übernimmt sie ohne Auto-Update", async () => {
    const installed = await Promise.all(
      (await db.listServers()).map(async (entry) => ({ server: entry, jars: await readInstalled(entry) })),
    );
    const suggestions = await findSuggestions(installed, []);
    expect(suggestions).toMatchObject([{ slug: "demo", loader: "paper", installed: [{ version: "1.0" }, { version: "1.0" }] }]);
    await adopt(suggestions);
    expect(await db.listPlugins()).toMatchObject([{ ref: "demo", name: "Demo", auto_update: 0, current_version: "1.0" }]);
    expect(await findSuggestions(installed, await db.listPlugins())).toEqual([]);
  });

  describe("Worker", () => {
    const run = async (handlers: ConstructorParameters<typeof Runner>[0]) => {
      const runner = new Runner(handlers);
      await runner.tick();
      await runner.drain();
    };
    const makeDue = () => raw.query("UPDATE jobs SET run_after = UTC_TIMESTAMP() - INTERVAL 1 SECOND");

    it("wiederholt nach Fehlern und gibt nach dem letzten Versuch auf", async () => {
      const id = (await enqueue({ type: "t", title: "T", maxAttempts: 2 }))!;
      const handlers = { t: async () => Promise.reject(new Error("kaputt")) };
      await run(handlers);
      expect(await getJob(id)).toMatchObject({ status: "queued", attempts: 1, error: "kaputt" });
      await makeDue();
      await run(handlers);
      expect(await getJob(id)).toMatchObject({ status: "error", attempts: 2 });
      expect((await listJobLogs(id)).filter((entry) => entry.level === "error")).toHaveLength(2);
    });

    it("bricht nach dem Zeitlimit am nächsten sicheren Punkt ab", async () => {
      const id = (await enqueue({ type: "t", title: "T", timeoutMs: 1 }))!;
      await run({
        t: async (_, { checkpoint }) => {
          await new Promise((resolve) => setTimeout(resolve, 10));
          checkpoint();
        },
      });
      expect(await getJob(id)).toMatchObject({ status: "error", error: expect.stringContaining("Zeitlimit") });
    });

    it("verwechselt lange Schlüssel mit gleichem Anfang nicht", async () => {
      const prefix = `update-check:auto:${Array.from({ length: 80 }, (_, index) => index).join(",")}`;
      expect(await enqueue({ type: "t", title: "T", dedupeKey: `${prefix},900` })).not.toBeNull();
      expect(await enqueue({ type: "t", title: "T", dedupeKey: `${prefix},901` })).not.toBeNull();
      expect(await enqueue({ type: "t", title: "T", dedupeKey: `${prefix},901` })).toBeNull();
    });

    it("legt wartende Aufgaben nicht doppelt an, laufende blockieren aber keine neue", async () => {
      const job = { type: "t", title: "T", dedupeKey: "k", lockKey: "l" };
      expect(await enqueue(job)).not.toBeNull();
      expect(await enqueue(job)).toBeNull();
      expect(await claimJob(["t"])).not.toBeNull();
      expect(await enqueue(job)).not.toBeNull();
      // Gleicher lockKey: wartet, bis die erste fertig ist
      expect(await claimJob(["t"])).toBeNull();
    });

    it("übernimmt nach einem Absturz unterbrochene Aufgaben", async () => {
      const again = (await enqueue({ type: "t", title: "T", maxAttempts: 2 }))!;
      const once = (await enqueue({ type: "t", title: "T" }))!;
      await claimJob(["t"]);
      await claimJob(["t"]);
      await recoverJobs();
      expect((await getJob(again))!.status).toBe("queued");
      expect((await getJob(once))!.status).toBe("error");
    });

    it("withLock arbeitet pro Schlüssel nacheinander, auch nach einem Fehler", async () => {
      const log: string[] = [];
      const job = (name: string, fail = false) => async () => {
        log.push(`${name} start`);
        await new Promise((resolve) => setTimeout(resolve, 20));
        log.push(`${name} ende`);
        if (fail) throw new Error(name);
      };
      const first = withLock("k", job("a", true));
      await new Promise((resolve) => setTimeout(resolve, 5));
      await Promise.allSettled([first, withLock("k", job("b"))]);
      expect(log).toEqual(["a start", "a ende", "b start", "b ende"]);
      await expect(withLock("k", () => withLock("k", job("c"), 0))).rejects.toThrow("andere Aktion");
    });
  });

  it("filtert und blättert im Verlauf", async () => {
    for (const version of ["2", "3"]) {
      await deployToServers([await server()], [await pack("Demo", version)], manual);
      await check();
    }
    await deployToServers([await server("Test2")], [await pack("Demo", "1.0")], manual);
    expect(await db.countDeployments({ scope: null, status: "success" })).toBe(2);
    expect(await db.countDeployments({ scope: null, serverId: (await server("Test2")).id })).toBe(1);
    expect(await db.countDeployments({ scope: null, search: "%" })).toBe(0);
    expect((await db.listDeployments({ scope: null, search: "dem" }, 1, 1))[0].version).toBe("3");
  });
});
