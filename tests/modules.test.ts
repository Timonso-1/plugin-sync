import JSZip from "jszip";
import mysql from "mysql2/promise";
import { createHash, createHmac } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/webhooks/github/route";
import * as db from "@/lib/db";
import { listJobs } from "@/lib/jobs";
import { BACKUP_DIR } from "@/lib/swap";
import { timing } from "@/lib/timing";
import { getModuleConfig, saveModuleConfig } from "@/modules/config";
import { DEFAULT_PR_CONFIG, type PrServerConfig } from "@/modules/pr-server/config";
import { buildFiles } from "@/modules/pr-server/files";
import { formatFiles, formatRepos, parseEnvironment, parseFiles, parsePrForm, parseRepos } from "@/modules/pr-server/form";
import { pickJar } from "@/modules/pr-server/github";
import { refuseDelete, rejectPull, type PullRequest } from "@/modules/pr-server/policy";
import { cleanupPrServers, deletePr, deployPr } from "@/modules/pr-server/service";
import { findPrServer } from "@/modules/pr-server/store";
import { latestBuild } from "@/modules/server-updater/papermc";
import { planSoftware } from "@/modules/server-updater/plan";
import { checkSoftware, detectSoftware, updateServerSoftware } from "@/modules/server-updater/service";
import { getSoftware, listSoftware, saveSoftware, updateSoftware, type SoftwareRow } from "@/modules/server-updater/store";
import type { JobContext } from "@/worker/handlers";
import { FakePelican } from "./helpers/fake-pelican";
import { makeJar } from "./helpers/jar";

const prConfig: PrServerConfig = {
  ...DEFAULT_PR_CONFIG,
  enabled: true,
  repos: [{ repo: "Timonso-1/demo", artifact: "", jar: "", dependencies: [] }],
  allowedAuthors: ["Timonso-1"],
  players: [{ name: "Timonso", uuid: "00000000-0000-0000-0000-000000000001" }],
  nodeId: 1,
  eggId: 2,
  databaseHostId: 3,
  files: [{ path: "/plugins/demo/config.yml", content: "password: {{DB_PASSWORD}}\n" }],
  acceptEula: true,
};

const pull = (extra: Partial<PullRequest> = {}): PullRequest => ({
  number: 5,
  title: "Neues Feature",
  state: "open",
  author: "timonso-1",
  headSha: "a".repeat(40),
  headRepoId: 1,
  baseRepoId: 1,
  ...extra,
});

describe("PR-Testserver: Regeln", () => {
  it.each([
    [{}, {}, null],
    [{ headRepoId: 2 }, {}, "Fork"],
    [{ headRepoId: null }, {}, "Fork"],
    [{ author: "fremder" }, {}, "nicht freigegeben"],
    [{ author: "" }, {}, "nicht freigegeben"],
    [{ state: "closed" as const }, {}, "geschlossen"],
    [{}, { enabled: false }, "abgeschaltet"],
    [{}, { repos: [] }, "nicht eingetragen"],
  ])("PR %o mit Einstellungen %o", (changes, config, expected) => {
    const result = rejectPull(pull(changes), "timonso-1/DEMO", { ...prConfig, ...config });
    if (expected === null) expect(result).toBeNull();
    else expect(result).toContain(expected);
  });

  it("löscht nur Server mit passender Kennung und ID", () => {
    const row = { external_id: "pluginsync-pr:abc", panel_id: 9 };
    const own = { id: 9, identifier: "x", external_id: "pluginsync-pr:abc" };
    expect(refuseDelete(row, own, [])).toBeNull();
    expect(refuseDelete({ ...row, panel_id: null }, own, [])).toBeNull();
    expect(refuseDelete(row, { ...own, external_id: null }, [])).not.toBeNull();
    expect(refuseDelete(row, { ...own, external_id: "pluginsync-pr:andere" }, [])).not.toBeNull();
    expect(refuseDelete(row, { ...own, id: 10 }, [])).not.toBeNull();
    expect(refuseDelete(row, own, ["x"])).not.toBeNull();
    expect(refuseDelete({ external_id: "", panel_id: 9 }, { ...own, external_id: "" }, [])).not.toBeNull();
    expect(refuseDelete({ external_id: "pluginsync-pr:", panel_id: 9 }, { ...own, external_id: "pluginsync-pr:" }, [])).not.toBeNull();
  });

  it("liest und schreibt die Einstellungen", () => {
    const text = "a/b ; build ; -all\\.jar$ ; luckperms, vault\nc/d";
    const parsed = parseRepos(text) as { value: PrServerConfig["repos"] };
    expect(parsed.value).toEqual([
      { repo: "a/b", artifact: "build", jar: "-all\\.jar$", dependencies: ["luckperms", "vault"] },
      { repo: "c/d", artifact: "", jar: "", dependencies: [] },
    ]);
    expect(formatRepos(parsed.value)).toBe(text);
    expect(parseRepos("a")).toHaveProperty("error");
    expect(parseRepos("a/b ; (")).toHaveProperty("error");
    expect(parseEnvironment("A=1=2\nB=")).toEqual({ value: { A: "1=2", B: "" } });
    const files = "=== /plugins/x/config.yml\na: 1\n  b: 2";
    expect(formatFiles((parseFiles(files) as { value: PrServerConfig["files"] }).value)).toBe(files);
    expect(parseFiles("=== /../etc/passwd\nx")).toHaveProperty("error");
  });

  it("lässt sich ohne vollständige Angaben nicht einschalten und deckelt Anzahl und RAM", async () => {
    const form = new FormData();
    for (const [key, value] of Object.entries({ port_from: "25600", port_to: "25610", memory_mb: "2048", disk_mb: "5120", cpu_percent: "200", max_servers: "2", expiry_hours: "24", enabled: "on" })) form.set(key, value);
    expect(await parsePrForm(form, DEFAULT_PR_CONFIG)).toEqual({ error: expect.stringContaining("EULA") });
    form.set("max_servers", "3");
    form.set("memory_mb", "99999");
    expect(await parsePrForm(form, DEFAULT_PR_CONFIG)).toEqual({ error: expect.stringMatching(/RAM.*Anzahl/) });
  });

  it("schaltet die Whitelist ein und setzt nur Zugangsdaten der Testdatenbank ein", () => {
    const database = { host: "h", port: 1, name: "n", user: "u", password: "p$&w" };
    const files = new Map(buildFiles(prConfig, "demo#5", database).map((file) => [file.path, file.content]));
    expect(files.get("/server.properties")).toContain("white-list=true\nenforce-whitelist=true");
    expect(files.get("/server.properties")).toContain("online-mode=true");
    expect(JSON.parse(files.get("/whitelist.json")!)).toEqual(prConfig.players);
    expect(files.get("/plugins/demo/config.yml")).toBe("password: p$&w\n");
    expect(() => buildFiles(prConfig, "demo#5", null)).toThrow("Testdatenbank");
  });

  it("wählt genau eine Plugin-JAR aus dem Artefakt", async () => {
    const zip = new JSZip();
    zip.file("libs/demo-1.0.jar", await makeJar("Demo", "1.0"));
    zip.file("libs/demo-1.0-sources.jar", await makeJar("Demo", "1.0"));
    zip.file("libs/lib.jar", await new JSZip().file("x", "y").generateAsync({ type: "nodebuffer" }));
    const pack = () => zip.generateAsync({ type: "nodebuffer" });
    expect((await pickJar(await pack(), { jar: "" })).fileName).toBe("demo-1.0.jar");
    zip.file("libs/demo-1.0-all.jar", await makeJar("Demo", "1.0"));
    await expect(pickJar(await pack(), { jar: "" })).rejects.toThrow("Mehrere");
    expect((await pickJar(await pack(), { jar: "-all\\.jar$" })).fileName).toBe("demo-1.0-all.jar");
  });
});

describe("Server-Updater: Planung", () => {
  const software = (server_id: number, extra: Partial<SoftwareRow> = {}): SoftwareRow => ({
    server_id, project: "paper", jar_name: "server.jar", auto_update: 1, version: "1.21.10", build: 10, verified_build: null,
    skipped_build: null, latest_build: 11, backup_uuid: null, pending: null, last_error: null, checked_at: null, ...extra,
  });
  const server = (id: number, canary = 0) =>
    ({ id, name: `S${id}`, pelican_id: `s${id}`, canary, window_start: null, window_end: null }) as db.ServerRow;
  const servers = [server(1, 1), server(2, 1), server(3)];
  const plan = (rows: SoftwareRow[], list = servers) => rows.map((row) => planSoftware(row, rows, list));

  it("aktualisiert zuerst genau einen Testserver", () => {
    expect(plan([software(1), software(2), software(3)])).toEqual(["update", "stage", "stage"]);
  });
  it("macht nach dessen sauberem Start mit den übrigen weiter", () => {
    expect(plan([software(1, { build: 11, verified_build: 11 }), software(2), software(3)])).toEqual(["current", "update", "update"]);
    expect(plan([software(1, { build: 11, verified_build: 10 }), software(3)])).toEqual(["current", "stage"]);
  });
  it("hält nach einem Rollback auf dem Testserver alle an", () => {
    expect(plan([software(1, { skipped_build: 11 }), software(2), software(3)])).toEqual(["skipped", "blocked", "blocked"]);
  });
  it("geht ohne Testserver nicht automatisch los und trennt Minecraft-Versionen", () => {
    expect(plan([software(3)])).toEqual(["no-canary"]);
    expect(plan([software(1, { build: 11, verified_build: 11 }), software(3, { version: "1.21.8" })])).toEqual(["current", "no-canary"]);
  });
  it("fasst unbekannte, neuere und manuelle nicht an", () => {
    expect(plan([software(1, { build: null }), software(2, { build: 12 }), software(3, { auto_update: 0 })])).toEqual(["unknown", "current", "manual"]);
  });
  it("nimmt instabile Builds nur auf Wunsch", () => {
    const build = (id: number, channel: "BETA" | "STABLE") => ({ id, channel, sha256: "", size: 1, url: "" });
    const builds = [build(12, "BETA"), build(11, "STABLE")];
    expect(latestBuild(builds, false)?.id).toBe(11);
    expect(latestBuild(builds, true)?.id).toBe(12);
    expect(latestBuild([build(12, "BETA")], false)).toBeNull();
  });
});

const databaseUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!databaseUrl)("Module mit Datenbank", () => {
  const pelican = new FakePelican();
  const realFetch = globalThis.fetch;
  const context: JobContext = { jobId: 0, log: async () => undefined, checkpoint: () => undefined };
  let raw: mysql.Connection;
  let github: { pull: Record<string, unknown>; artifact: Buffer; artifacts: boolean; comments: string[]; commentIds: number };
  const jarOf = (version: string, build: number) => Buffer.from(`paper-${version}-${build}`);
  const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");

  const apiPull = (number: number, extra: Record<string, unknown> = {}) => ({
    number, title: `PR ${number}`, state: "open", user: { login: "Timonso-1" },
    head: { sha: String(number).repeat(40).slice(0, 40), repo: { id: 1 } }, base: { repo: { id: 1 } }, ...extra,
  });

  async function fakeFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
    const url = new URL(String(input));
    if (url.host === "fill.papermc.io") {
      if (url.pathname === "/v3/projects/paper") return Response.json({ versions: { "1.21": ["1.21.11", "1.21.10"] } });
      const version = url.pathname.match(/versions\/([^/]+)\/builds$/)![1];
      return Response.json(
        [11, 10].map((id) => ({
          id, channel: "STABLE",
          downloads: { "server:default": { checksums: { sha256: sha(jarOf(version, id)) }, size: 1, url: `https://jar.test/${version}/${id}` } },
        })),
      );
    }
    if (url.host === "jar.test") {
      const [, version, id] = url.pathname.split("/");
      return new Response(new Uint8Array(jarOf(version, Number(id))));
    }
    if (url.host === "api.github.com") {
      const path = url.pathname.replace("/repos/Timonso-1/demo", "");
      if (path.includes("/comments")) {
        github.comments.push((JSON.parse(String(init?.body)) as { body: string }).body);
        return Response.json({ id: init?.method === "PATCH" ? Number(path.split("/").pop()) : ++github.commentIds });
      }
      const number = path.match(/^\/pulls\/(\d+)$/)?.[1];
      if (number) return Response.json(github.pull[number] ?? apiPull(Number(number)));
      if (path === "/actions/runs") return Response.json({ workflow_runs: [{ id: 1, head_sha: url.searchParams.get("head_sha") }] });
      if (path === "/actions/runs/1/artifacts") {
        const artifact = { id: 2, name: "build", size_in_bytes: 10, expired: false, digest: `sha256:${sha(github.artifact)}` };
        return Response.json({ artifacts: github.artifacts ? [artifact] : [] });
      }
      if (path === "/actions/artifacts/2/zip") return new Response(new Uint8Array(github.artifact));
      return new Response(null, { status: 404 });
    }
    return realFetch(input, init);
  }

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: databaseUrl, PELICAN_API_KEY: "test-key", PELICAN_APPLICATION_KEY: "app-key", GITHUB_TOKEN: "t", GITHUB_WEBHOOK_SECRET: "geheim" });
    delete process.env.DISCORD_WEBHOOK_URL;
    Object.assign(timing, { pollMs: 5, settleMs: 0, offlineGraceMs: 30 });
    raw = await mysql.createConnection({ uri: databaseUrl! });
    await pelican.start();
    process.env.PELICAN_URL = pelican.url;
    vi.stubGlobal("fetch", fakeFetch);
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    await pelican.stop();
    await raw.end();
  });
  beforeEach(async () => {
    await db.listServers();
    for (const table of ["job_logs", "jobs", "settings", "pr_servers", "server_software", "deployments", "backups", "jar_cache", "start_checks", "plugins", "servers"]) {
      await raw.query(`DELETE FROM ${table}`);
    }
    pelican.servers.clear();
    pelican.panelServers.clear();
    pelican.databases.clear();
    pelican.failNext = [];
    pelican.failBackups = false;
    const zip = new JSZip().file("demo.jar", await makeJar("Demo", "1.0"));
    github = { pull: {}, artifact: await zip.generateAsync({ type: "nodebuffer" }), artifacts: true, comments: [], commentIds: 0 };
  });

  describe("Server-Updater", () => {
    const id = async (name = "Test1") => (await db.listServers()).find((entry) => entry.name === name)!.id;
    const jar = () => pelican.servers.get("srv1")!.files.get("/server.jar")!.data.toString();
    const auto = { version: "1.21.10", build: 11, manual: false };
    beforeEach(async () => {
      await saveModuleConfig("server-updater", { enabled: true, allowUnstable: false });
      for (const number of [1, 2]) {
        pelican.addServer(`srv${number}`);
        pelican.put(`srv${number}`, "/server.jar", jarOf("1.21.10", 10));
        pelican.put(`srv${number}`, "/logs/latest.log", Buffer.from("Done"));
        await db.addServer(`Test${number}`, `srv${number}`, "/plugins");
        await saveSoftware(await id(`Test${number}`), "paper", "server.jar", true);
      }
      await raw.query("UPDATE servers SET canary = 1 WHERE name = 'Test1'");
    });

    it("erkennt den Build und rollt erst den Testserver, dann den Rest aus", async () => {
      for (const name of ["Test1", "Test2"]) await detectSoftware(await id(name), context);
      expect(await listSoftware()).toMatchObject([{ version: "1.21.10", build: 10 }, { version: "1.21.10", build: 10 }]);
      const planned = async () =>
        (await listJobs()).filter((job) => job.type === "software-update").map((job) => (JSON.parse(job.payload) as { serverId: number }).serverId);
      await checkSoftware(context);
      expect(await planned()).toEqual([await id("Test1")]);

      await updateServerSoftware({ serverId: await id(), ...auto }, context);
      expect(jar()).toBe("paper-1.21.10-11");
      expect(await getSoftware(await id())).toMatchObject({ build: 11, verified_build: 11, pending: null });
      expect(pelican.servers.get("srv1")!.backups.size).toBe(1);
      expect(pelican.names("srv1", `/${BACKUP_DIR}`)).toEqual([]);
      await raw.query("DELETE FROM jobs");
      await checkSoftware(context);
      expect(await planned()).toEqual([await id("Test2")]);
    });

    it("macht ohne erfolgreiches Backup nichts", async () => {
      await updateSoftware(await id(), { version: "1.21.10", build: 10 });
      pelican.failBackups = true;
      await expect(updateServerSoftware({ serverId: await id(), ...auto }, context)).rejects.toThrow("Backup");
      expect(jar()).toBe("paper-1.21.10-10");
      expect(pelican.servers.get("srv1")!.powerSignals).toEqual([]);
    });

    it.each([
      ["Ladefehler", { state: "running", log: "Error occurred while enabling Demo v1 (Is it up to date?)" }],
      ["Absturz", { state: "offline", log: "" }],
    ])("setzt nach %s die alte JAR zurück und überspringt den Build", async (_, broken) => {
      await updateSoftware(await id(), { version: "1.21.10", build: 10 });
      pelican.servers.get("srv1")!.boot = () => (jar().endsWith("-11") ? broken : { state: "running", log: "Done" });
      await expect(updateServerSoftware({ serverId: await id(), ...auto }, context)).rejects.toThrow("wiederhergestellt");
      expect(jar()).toBe("paper-1.21.10-10");
      expect(pelican.servers.get("srv1")!.state).toBe("running");
      expect(await getSoftware(await id())).toMatchObject({ build: 10, skipped_build: 11, pending: null });
      expect(pelican.servers.get("srv1")!.backups.size).toBe(1);
      await checkSoftware(context);
      expect((await listJobs()).filter((job) => job.type === "software-update")).toEqual([]);
    });

    it("lastet Fehler, die es vorher schon gab, nicht dem Update an", async () => {
      await updateSoftware(await id(), { version: "1.21.10", build: 10 });
      const log = "Error occurred while enabling Alt v1 (Is it up to date?)";
      pelican.put("srv1", "/logs/latest.log", Buffer.from(log));
      pelican.servers.get("srv1")!.boot = () => ({ state: "running", log });
      await updateServerSoftware({ serverId: await id(), ...auto }, context);
      expect(jar()).toBe("paper-1.21.10-11");
    });

    it("wechselt die Minecraft-Version nur von Hand", async () => {
      await updateSoftware(await id(), { version: "1.21.10", build: 10 });
      const target = { serverId: await id(), version: "1.21.11" };
      await expect(updateServerSoftware({ ...target, manual: false }, context)).rejects.toThrow("derselben Minecraft-Version");
      expect(jar()).toBe("paper-1.21.10-10");
      await updateServerSoftware({ ...target, manual: true }, context);
      expect(await getSoftware(await id())).toMatchObject({ version: "1.21.11", build: 11 });
    });

    it("spielt nach einem gescheiterten Versionswechsel das ganze Backup zurück", async () => {
      await updateSoftware(await id(), { version: "1.21.10", build: 10 });
      pelican.put("srv1", "/world/level.dat", Buffer.from("alt"));
      pelican.servers.get("srv1")!.boot = () => {
        if (!jar().includes("1.21.11")) return { state: "running", log: "Done" };
        pelican.put("srv1", "/world/level.dat", Buffer.from("umgewandelt"));
        return { state: "offline", log: "" };
      };
      await expect(updateServerSoftware({ serverId: await id(), version: "1.21.11", manual: true }, context)).rejects.toThrow("Backup vollständig");
      expect(jar()).toBe("paper-1.21.10-10");
      expect(pelican.servers.get("srv1")!.files.get("/world/level.dat")!.data.toString()).toBe("alt");
      expect(pelican.servers.get("srv1")!.state).toBe("running");
    });

    it("setzt nach einem Absturz des Workers beim Prüfen fort, statt erneut zu tauschen", async () => {
      await updateSoftware(await id(), { version: "1.21.10", build: 10 });
      pelican.servers.get("srv1")!.directories.add(`/${BACKUP_DIR}`);
      pelican.put("srv1", `/${BACKUP_DIR}/alt.jar`, jarOf("1.21.10", 10));
      pelican.put("srv1", "/server.jar", jarOf("1.21.10", 11));
      const pending = { fromVersion: "1.21.10", fromBuild: 10, toVersion: "1.21.10", toBuild: 11, jarBackup: "alt.jar", panelBackup: "x", knownErrors: [], since: 0 };
      await updateSoftware(await id(), { pending: JSON.stringify(pending) });
      pelican.servers.get("srv1")!.boot = () => (jar().endsWith("-11") ? { state: "offline", log: "" } : { state: "running", log: "Done" });
      await expect(updateServerSoftware({ serverId: await id(), ...auto }, context)).rejects.toThrow("wiederhergestellt");
      expect(jar()).toBe("paper-1.21.10-10");
      expect(pelican.servers.get("srv1")!.backups.size).toBe(0);
    });

    it("bricht ab, wenn die JAR nicht mehr der bekannte Build ist", async () => {
      await updateSoftware(await id(), { version: "1.21.10", build: 10 });
      pelican.put("srv1", "/server.jar", Buffer.from("von Hand getauscht"));
      await expect(updateServerSoftware({ serverId: await id(), ...auto }, context)).rejects.toThrow("neu erkannt");
      expect(jar()).toBe("von Hand getauscht");
    });
  });

  describe("PR-Testserver", () => {
    const deploy = (number: number) => deployPr({ repo: "Timonso-1/demo", number }, context);
    const row = (number: number) => findPrServer("Timonso-1/demo", number);
    beforeEach(() => saveModuleConfig("pr-server", prConfig));

    it("legt einen Server an, kommentiert, aktualisiert ihn und löscht ihn wieder", async () => {
      await deploy(5);
      const [[panelId, created]] = pelican.panelServers;
      expect(created.body).toMatchObject({ user: 7, egg: 2, allocation: { default: 3 }, limits: { memory: 2048, swap: 0 }, environment: { SERVER_JARFILE: "server.jar" } });
      expect(await row(5)).toMatchObject({ status: "running", panel_id: panelId, address: "10.0.0.1:25601" });
      const files = pelican.servers.get(created.identifier)!.files;
      expect(files.get("/server.properties")!.data.toString()).toContain("white-list=true");
      expect(files.get("/plugins/demo/config.yml")!.data.toString()).toBe("password: test-db-pw\n");
      expect(pelican.names(created.identifier, "/plugins")).toEqual(["demo.jar"]);
      expect(github.comments.at(-1)).toContain("10.0.0.1:25601");
      expect(github.comments.join()).not.toContain("test-db-pw");
      // Taucht nirgends als eigener Server auf
      expect(await db.listServers()).toEqual([]);

      github.artifact = await new JSZip().file("demo.jar", await makeJar("Demo", "1.1", 10)).generateAsync({ type: "nodebuffer" });
      await deploy(5);
      expect(pelican.panelServers.size).toBe(1);
      expect(github.commentIds).toBe(1);
      expect(github.comments.at(-1)).toContain("Demo 1.1");

      await deletePr({ id: (await row(5))!.id, reason: "closed" }, context);
      expect(pelican.panelServers.size).toBe(0);
      expect(await row(5)).toMatchObject({ status: "deleted", server_id: null });
      const [left] = await raw.query<mysql.RowDataPacket[]>("SELECT * FROM servers");
      expect(left).toEqual([]);
    });

    it("prüft Fork und Account über die API und nicht über den Webhook", async () => {
      github.pull["5"] = apiPull(5, { head: { sha: "5".repeat(40), repo: { id: 99 } } });
      github.pull["6"] = apiPull(6, { user: { login: "fremder" } });
      await deploy(5);
      await deploy(6);
      expect(pelican.panelServers.size).toBe(0);
      expect(await row(5)).toBeNull();
    });

    it("hält höchstens zwei Server und lässt den dritten nachrücken", async () => {
      for (const number of [1, 2, 3]) await deploy(number);
      expect(pelican.panelServers.size).toBe(2);
      expect((await row(3))!.status).toBe("waiting");
      await deletePr({ id: (await row(1))!.id, reason: "closed" }, context);
      expect((await listJobs())[0]).toMatchObject({ type: "pr-deploy", title: "Testserver für Timonso-1/demo#3" });
      await deploy(3);
      expect((await row(3))!.status).toBe("running");
    });

    it("weigert sich, einen fremden oder eigenen Server zu löschen", async () => {
      await deploy(5);
      const [[panelId, created]] = pelican.panelServers;
      const { id } = (await row(5))!;
      const original = created.external_id;
      created.external_id = "etwas anderes";
      await expect(deletePr({ id, reason: "closed" }, context)).rejects.toThrow("nicht gelöscht");
      created.external_id = original;
      await raw.query("UPDATE servers SET kind = 'managed'");
      await expect(deletePr({ id, reason: "closed" }, context)).rejects.toThrow("eigener Server");
      expect(pelican.panelServers.has(panelId)).toBe(true);
    });

    it("nimmt nach einem Abbruch den schon angelegten Server, statt einen zweiten anzulegen", async () => {
      pelican.failNext = ["upload"];
      await expect(deploy(5)).rejects.toThrow();
      await raw.query("UPDATE pr_servers SET panel_id = NULL, server_id = NULL");
      await deploy(5);
      expect(pelican.panelServers.size).toBe(1);
      expect((await row(5))!.status).toBe("running");
    });

    it("zeigt Ladefehler am PR und lässt den Server zum Nachsehen stehen", async () => {
      const add = pelican.addServer.bind(pelican);
      const spy = vi.spyOn(pelican, "addServer").mockImplementation((...args) => {
        const server = add(...args);
        server.boot = () => ({ state: "running", log: "Error occurred while enabling Demo v1.0 (Is it up to date?)" });
        return server;
      });
      await deploy(5);
      spy.mockRestore();
      expect(await row(5)).toMatchObject({ status: "failed" });
      expect(github.comments.at(-1)).toContain("Plugin failed to load");
      expect(pelican.panelServers.size).toBe(1);
    });

    it("räumt Abgelaufene und Geschlossene ab, ein neuer Commit verlängert", async () => {
      for (const number of [1, 2]) await deploy(number);
      await raw.query("UPDATE pr_servers SET expires_at = UTC_TIMESTAMP() - INTERVAL 1 HOUR WHERE pr_number = 1");
      github.pull["2"] = apiPull(2, { state: "closed" });
      await cleanupPrServers(context);
      const deletes = (await listJobs()).filter((job) => job.type === "pr-delete").map((job) => (JSON.parse(job.payload) as { reason: string }).reason);
      expect(deletes.sort()).toEqual(["closed", "expired"]);
      await deploy(1);
      await deletePr({ id: (await row(1))!.id, reason: "expired" }, context);
      expect((await row(1))!.status).toBe("running");
    });

    it("macht ohne Artefakt nichts", async () => {
      github.artifacts = false;
      await deploy(5);
      expect(await row(5)).toBeNull();
    });
  });

  describe("Webhook", () => {
    const send = (event: string, payload: unknown, secret = "geheim") => {
      const body = JSON.stringify(payload);
      const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
      return POST(new Request("http://x/api/webhooks/github", { method: "POST", body, headers: { "x-github-event": event, "x-hub-signature-256": signature } }));
    };
    const repository = { full_name: "Timonso-1/demo" };
    const run = { action: "completed", repository, workflow_run: { event: "pull_request", conclusion: "success", head_branch: "b", pull_requests: [{ number: 5 }] } };
    beforeEach(() => saveModuleConfig("pr-server", prConfig));

    it("lehnt falsche oder fehlende Signaturen ab und legt dann nichts an", async () => {
      expect((await send("workflow_run", run, "falsch")).status).toBe(401);
      expect((await POST(new Request("http://x", { method: "POST", body: JSON.stringify(run) }))).status).toBe(401);
      expect(await listJobs()).toEqual([]);
    });

    it("startet nur nach erfolgreichen PR-Läufen eingetragener Repos", async () => {
      expect((await send("workflow_run", { ...run, workflow_run: { ...run.workflow_run, conclusion: "failure" } })).status).toBe(200);
      expect((await send("workflow_run", { ...run, workflow_run: { ...run.workflow_run, event: "push" } })).status).toBe(200);
      expect((await send("workflow_run", { ...run, repository: { full_name: "fremd/repo" } })).status).toBe(200);
      expect(await listJobs()).toEqual([]);
      expect((await send("workflow_run", run)).status).toBe(202);
      // Doppelte Zustellung erzeugt keine zweite Aufgabe
      await send("workflow_run", run);
      expect((await listJobs()).map((job) => job.type)).toEqual(["pr-deploy"]);
    });

    it("löscht beim Schließen auch bei abgeschaltetem Modul", async () => {
      await deployPr({ repo: "Timonso-1/demo", number: 5 }, context);
      await saveModuleConfig("pr-server", { ...(await getModuleConfig("pr-server")), enabled: false });
      expect((await send("workflow_run", run)).status).toBe(200);
      expect((await send("pull_request", { action: "closed", number: 5, repository })).status).toBe(202);
      expect((await listJobs()).map((job) => job.type)).toEqual(["pr-delete"]);
    });
  });
});
