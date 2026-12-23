import mysql from "mysql2/promise";
import { createHash } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as db from "@/lib/db";
import { BACKUP_DIR, deployToServers, rollback, type JarPackage } from "@/lib/deploy";
import { readInstalled } from "@/lib/inventory";
import { readPluginMeta } from "@/lib/jar";
import { runUpdateCheck } from "@/lib/updater";
import { FakePelican } from "./helpers/fake-pelican";
import { makeJar } from "./helpers/jar";

// Braucht eine leere MySQL- oder MariaDB-Datenbank. Die Tabellen darin werden gelöscht!
const databaseUrl = process.env.TEST_DATABASE_URL;

const TABLES = ["jar_cache", "backups", "deployments", "plugin_servers", "plugins", "servers"];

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
  const manual = { restart: true, trigger: "manual" } as const;

  beforeAll(async () => {
    raw = await mysql.createConnection({ uri: databaseUrl! });
    for (const table of TABLES) await raw.query(`DROP TABLE IF EXISTS ${table}`);
    for (const statement of LEGACY) await raw.query(statement);
    process.env.DATABASE_URL = databaseUrl;
    process.env.PELICAN_API_KEY = "test-key";
    process.env.DISCORD_WEBHOOK_URL = "https://discord.test/hook";
    await pelican.start();
    process.env.PELICAN_URL = pelican.url;

    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("https://discord.test/")) {
        discord.push(JSON.parse(String(init?.body)));
        return new Response(null, { status: 204 });
      }
      if (url.startsWith("https://api.modrinth.com/")) {
        const sha512 = release.sha512 ?? createHash("sha512").update(release.data).digest("hex");
        return Response.json([
          {
            version_number: release.version,
            version_type: "release",
            date_published: "2026-01-01",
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
    const [backup] = await db.listBackups();
    const result = await rollback(backup.id, true);
    expect(result.outcomes[0].status).toBe("success");
    expect(pelican.names("srv1", "/plugins")).toEqual(["Demo-1.0.jar"]);
    expect((await db.listBackups()).map((entry) => entry.version)).toEqual(["2.0"]);
  });

  it("verliert bei einem gescheiterten Rollback weder Backup noch aktuelle Version", async () => {
    await deployToServers([await server()], [await pack("Demo", "2.0")], manual);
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
      expect((await db.dashboardStats()).updatesAvailable).toBe(0);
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
      expect((await db.dashboardStats()).updatesAvailable).toBe(1);
      expect(await runUpdateCheck({ pluginIds: [id], force: true })).toMatchObject({ updated: ["Demo"] });
    });

    it("holt eine zurückgerollte Version nicht automatisch zurück, die nächste aber schon", async () => {
      await addDemo(["Test1"]);
      await runUpdateCheck();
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
      const target = await server();
      await db.updateServer(target.id, target.name, target.plugin_dir, false);
      await runUpdateCheck();
      expect(pelican.names("srv1", "/plugins")).toEqual(["Demo-2.0.jar"]);
      expect(pelican.servers.get("srv1")!.powerSignals).toEqual([]);
    });
  });

  it("filtert und blättert im Verlauf", async () => {
    for (const version of ["2", "3"]) await deployToServers([await server()], [await pack("Demo", version)], manual);
    await deployToServers([await server("Test2")], [await pack("Demo", "1.0")], manual);
    expect(await db.countDeployments({ status: "success" })).toBe(2);
    expect(await db.countDeployments({ serverId: (await server("Test2")).id })).toBe(1);
    expect(await db.countDeployments({ search: "%" })).toBe(0);
    expect((await db.listDeployments(1, 1, { search: "dem" }))[0].version).toBe("3");
  });
});
