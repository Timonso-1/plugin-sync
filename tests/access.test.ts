import mysql from "mysql2/promise";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const databaseUrl = process.env.TEST_DATABASE_URL;
const session = vi.hoisted(() => {
  process.env.ALLOWED_USERS = "github:1";
  process.env.PELICAN_URL = "http://pelican.test";
  process.env.PELICAN_API_KEY = "test";
  if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  return { user: null as { id: string; name: string } | null };
});
vi.mock("@/auth", () => ({ auth: async () => (session.user ? { user: session.user } : null) }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

const actions = await import("@/app/actions");
const moduleActions = await import("@/app/module-actions");
const accessActions = await import("@/app/access-actions");
const serverActions = await import("@/app/server-actions");
const { GET: consoleStream } = await import("@/app/api/servers/[id]/console/route");
const { POST: upload } = await import("@/app/api/deploy/route");
const { GET: live } = await import("@/app/api/servers/[id]/live/route");
const { GET: startCheck } = await import("@/app/api/servers/[id]/start-check/route");
const jobs = await import("@/lib/jobs");
const access = await import("@/lib/access");
const db = await import("@/lib/db");
const { DENIED } = await import("@/lib/session");
const { Ability, ADMIN } = await import("@/lib/permissions");

const TABLES = ["access_grants", "access_role_members", "access_roles", "access_users", "audit_log", "server_software", "job_logs", "jobs", "settings", "backups", "config_backups", "deployments", "plugin_servers", "plugins", "servers"];

const form = (values: Record<string, string | string[]>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) for (const entry of [value].flat()) data.append(key, entry);
  return data;
};

describe.skipIf(!databaseUrl)("Zugriff", () => {
  let raw: mysql.Connection;
  let one: number;
  let two: number;
  const signIn = (id: string) => (session.user = { id, name: id });
  const abilityOf = async (id: string) => new Ability(await access.permissionsOf(id));
  const role = async (name: string) => (await access.listRoles()).find((entry) => entry.name === name)!;

  beforeAll(async () => {
    raw = await mysql.createConnection({ uri: databaseUrl! });
    await db.ping();
  });
  afterAll(() => raw.end());

  beforeEach(async () => {
    // Kein Test darf nach draußen, auch nicht zu Pelican
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("Netzwerk gesperrt"))));
    for (const table of TABLES) await raw.query(`DELETE FROM ${table}`);
    await db.addServer("Eins", "eins", "/plugins");
    await db.addServer("Zwei", "zwei", "/plugins");
    [one, two] = (await db.listServers()).map((server) => server.id);
    await raw.query("INSERT INTO access_roles (name, is_admin) VALUES ('Administrator', 1)");
    await access.inviteUser("github:2", "Bea");
    signIn("github:2");
  });

  it("legt die Startrollen genau einmal an", async () => {
    const connection = (await import("@/lib/database")).createPool(1);
    const { seedRoles } = await import("@/lib/access-schema");
    const single = await connection.getConnection();
    await raw.query("DELETE FROM access_roles");
    await seedRoles(single);
    expect((await access.listRoles()).map((entry) => entry.name)).toEqual(["Administrator", "Deployer", "Zuschauer"]);
    await access.deleteRole((await role("Deployer")).id);
    await seedRoles(single);
    expect((await access.listRoles()).map((entry) => entry.name)).toEqual(["Administrator", "Zuschauer"]);
    single.release();
    await connection.end();
  });

  it("lässt nur Freigegebene und ALLOWED_USERS hinein", async () => {
    expect(await access.mayLogin("github:1")).toBe(true);
    expect(await access.mayLogin("github:2")).toBe(true);
    expect(await access.mayLogin("github:3")).toBe(false);
    // Ein gemerkter Name allein ist keine Freigabe, etwa nachdem jemand aus ALLOWED_USERS entfernt wurde
    await access.rememberLogin("github:3", "Früher");
    expect(await access.mayLogin("github:3")).toBe(false);
    expect(await access.permissionsOf("github:3")).toEqual([]);
    await access.removeUser("github:2");
    expect(await access.mayLogin("github:2")).toBe(false);
  });

  it("verbindet Rollen und Einzelrechte", async () => {
    await access.createRole("Tester", null);
    await access.addGrant({ roleId: (await role("Tester")).id }, "deploy", one);
    await access.addMember((await role("Tester")).id, "github:2");
    await access.addGrant({ userId: "github:2" }, "restart", null);
    await access.addGrant({ userId: "github:2" }, "restart", null);
    expect(await access.listGrants()).toHaveLength(2);
    const ability = await abilityOf("github:2");
    expect([ability.canOn("deploy", one), ability.canOn("deploy", two), ability.canOn("restart", two)]).toEqual([true, false, true]);
  });

  it("weitet ein Recht nicht auf alle Server aus, wenn sein Server gelöscht wird", async () => {
    await access.addGrant({ userId: "github:2" }, "deploy", one);
    await db.deleteServer(one);
    expect(await access.listGrants()).toEqual([]);
    expect((await abilityOf("github:2")).canOn("deploy", two)).toBe(false);
  });

  it("zeigt nur Einträge erlaubter Server", async () => {
    const entry = { plugin_name: "P", version: "1", file_name: null, removed: null, message: null, trigger: "manual", action: "deploy", status: "error" } as const;
    await db.logDeployment({ ...entry, server_id: one, server_name: "Eins" });
    await db.logDeployment({ ...entry, server_id: two, server_name: "Zwei" });
    await db.logDeployment({ ...entry, server_id: null, server_name: "Entfernt" });
    const names = async (scope: number[] | null) => (await db.listDeployments({ scope }, 10)).map((row) => row.server_name);
    expect(await names([one])).toEqual(["Eins"]);
    expect(await names([])).toEqual([]);
    expect(await names(null)).toHaveLength(3);
    expect(await db.dashboardStats([one])).toMatchObject({ servers: 1, errors24h: 1 });
    expect(await db.dashboardStats([])).toMatchObject({ servers: 0, plugins: 0, errors24h: 0 });
    expect((await db.dailyActivity([one], 7)).map((day) => day.error)).toEqual([0, 0, 0, 0, 0, 0, 1]);
  });

  it("zeigt das Ergebnis einer Startprüfung nur mit Recht auf den Server", async () => {
    const job = (await jobs.enqueue({ type: "start-check", title: "P", payload: { serverId: one } }))!;
    const other = (await jobs.enqueue({ type: "update-check", title: "U", payload: { serverId: one } }))!;
    const ask = async (server: number, id: number) => {
      const response = await startCheck(new Request(`http://x/?job=${id}`), { params: Promise.resolve({ id: String(server) }) });
      return response.ok ? await response.json() : response.status;
    };
    expect(await ask(one, job)).toBe(404);
    await access.addGrant({ userId: "github:2" }, "view", null);
    expect(await ask(two, job)).toBe(404);
    expect(await ask(one, other)).toBe(404);
    expect(await ask(one, job)).toEqual({ status: "queued", reverted: [], message: null });

    await jobs.finishJob(job, null);
    expect(await ask(one, job)).toMatchObject({ verdict: "unclear" });
    await jobs.logJob(job, "info", "Sauber gestartet: P");
    expect(await ask(one, job)).toMatchObject({ verdict: "clean", message: "Sauber gestartet: P" });
    const entry = { plugin_name: "P", version: "1", file_name: null, removed: null, message: null, status: "success", server_id: one, server_name: "Eins" } as const;
    await db.logDeployment({ ...entry, trigger: "manual", action: "rollback" });
    expect(await ask(one, job)).toMatchObject({ verdict: "clean" });
    await db.logDeployment({ ...entry, trigger: "auto", action: "rollback" });
    expect(await ask(one, job)).toMatchObject({ verdict: "reverted", reverted: [{ plugin: "P", status: "success", message: null }] });
    session.user = null;
    expect(await ask(one, job)).toBe(401);
  });

  describe("jede Server Action prüft das Recht", () => {
    /** Aufruf je Action. Eine neue ohne Eintrag lässt den Test scheitern. */
    const calls: Record<string, (ids: { config: number; backup: number; plugin: number; grant: number; role: number }) => Promise<unknown>> = {
      previewDeploy: () => actions.previewDeploy([one, two], [{ meta: { name: "P", version: "1", kind: "bukkit", requires: { paper: [] } }, fileName: "p.jar", size: 1 }]),
      rollbackBackup: ({ backup }) => actions.rollbackBackup(backup, null),
      removeInstalled: () => actions.removeInstalled("P", null, form({ servers: [String(one), String(two)] })),
      adoptDetected: () => actions.adoptDetected(["x:paper"], null),
      addServer: () => actions.addServer(null, form({ name: "Neu", pelican_id: "neu" })),
      importServer: () => actions.importServer("neu", null),
      editServer: () => actions.editServer(two, null, form({ name: "Anders" })),
      restartServer: () => actions.restartServer(two, null),
      removeServer: () => actions.removeServer(one, null),
      addPlugin: () => actions.addPlugin(null, form({ source: "modrinth", ref: "x", servers: String(one) })),
      editPlugin: ({ plugin }) => actions.editPlugin(plugin, null, form({ source: "modrinth", ref: "boese" })),
      updatePluginNow: ({ plugin }) => actions.updatePluginNow(plugin, null),
      savePluginServers: ({ plugin }) => actions.savePluginServers(plugin, null, form({ servers: String(two) })),
      toggleAutoUpdate: ({ plugin }) => actions.toggleAutoUpdate(plugin, false, null),
      removePlugin: ({ plugin }) => actions.removePlugin(plugin, null),
      checkUpdates: () => actions.checkUpdates(null),
      saveUpdaterSettings: () => moduleActions.saveUpdaterSettings(null, form({ enabled: "on" })),
      savePrSettings: () => moduleActions.savePrSettings(null, form({})),
      configureSoftware: () => moduleActions.configureSoftware(two, null, form({ project: "paper", jar_name: "server.jar" })),
      checkSoftwareNow: () => moduleActions.checkSoftwareNow(null),
      updateSoftwareNow: () => moduleActions.updateSoftwareNow(two, null, form({ version: "1.21" })),
      deletePrServer: () => moduleActions.deletePrServer(1, null),
      redeployPrServer: () => moduleActions.redeployPrServer(1, null),
      sendConsoleCommand: () => serverActions.sendConsoleCommand(one, "op Boese"),
      saveConfigFile: () => serverActions.saveConfigFile(one, "a.yml", new FormData(), "x", true),
      loadConfigBackup: ({ config }) => serverActions.loadConfigBackup(config),
      compareConfig: () => serverActions.compareConfig(one, "a.yml"),
      addRole: () => accessActions.addRole(null, form({ name: "Neu" })),
      removeRole: (ids) => accessActions.removeRole(ids.role, null),
      setMembership: (ids) => accessActions.setMembership(ids.role, "github:2", true, null),
      addMemberTo: (ids) => accessActions.addMemberTo(ids.role, null, form({ user: "github:2" })),
      grant: () => accessActions.grant({ userId: "github:2" }, null, form({ action: "deploy", server: "all" })),
      revoke: (ids) => accessActions.revoke(ids.grant, null),
      invite: () => accessActions.invite(null, form({ provider: "discord", account: "123456789012345678" })),
      removePerson: () => accessActions.removePerson("github:2", null),
    };
    const exported = [actions, moduleActions, accessActions, serverActions].flatMap((file) =>
      Object.entries(file).filter(([, value]) => typeof value === "function").map(([name]) => name),
    );

    it("kennt alle Actions", () => {
      expect(exported.toSorted()).toEqual(Object.keys(calls).toSorted());
    });

    it.each(Object.keys(calls))("%s", async (name) => {
      // Darf auf Eins ansehen und installieren, sonst nichts
      await access.createRole("Eins", null);
      await access.addGrant({ roleId: (await role("Eins")).id }, "deploy", one);
      await access.addMember((await role("Eins")).id, "github:2");
      const plugin = await db.addPlugin(
        { source: "modrinth", ref: "p", asset_pattern: null, loaders: null, game_version: null, auto_update: true, stable_only: true },
        [one, two],
      );
      const backup = await db.addBackup({ server_id: one, plugin_name: "P", version: "1", file_name: "p.jar", backup_name: "b" });
      await db.addConfigBackup({ server_id: one, path: "a.yml", backup_name: "c", actor_name: "Bea" });
      const [{ id: config }] = await db.listConfigBackups(one, "a.yml");
      const [entry] = await access.listGrants();
      const snapshot = async () => Promise.all(TABLES.map(async (table) => (await raw.query(`SELECT * FROM ${table}`))[0]));

      const before = await snapshot();
      expect(await calls[name]({ config, backup, plugin, grant: entry.id, role: (await role("Eins")).id })).toEqual(DENIED);
      expect(await snapshot()).toEqual(before);
      expect(fetch).not.toHaveBeenCalled();
    });

    it("Upload auf einen fremden Server", async () => {
      await access.addGrant({ userId: "github:2" }, "deploy", one);
      const { makeJar } = await import("./helpers/jar");
      const send = async (servers: number[]) => {
        const body = form({ servers: servers.map(String) });
        body.append("jars", new File([new Uint8Array(await makeJar("P", "1"))], "p.jar"));
        const encoded = new Response(body);
        const bytes = await encoded.arrayBuffer();
        return upload(
          new Request("http://x/api/deploy", {
            method: "POST",
            headers: {
              "sec-fetch-site": "same-origin",
              "content-type": encoded.headers.get("content-type")!,
              "content-length": String(bytes.byteLength),
            },
            body: bytes,
          }),
        );
      };
      expect((await send([one, two])).status).toBe(403);
      expect(fetch).not.toHaveBeenCalled();
      // Auf dem erlaubten Server geht es weiter bis zu Pelican
      expect((await send([one])).status).not.toBe(403);
      expect(fetch).toHaveBeenCalled();
    });
  });

  it("öffnet die Konsole nur mit eigenem Recht", async () => {
    await access.addGrant({ userId: "github:2" }, "view", null);
    await access.addGrant({ userId: "github:2" }, "console", one);
    const ask = async (id: number) => (await consoleStream(new Request("http://x/"), { params: Promise.resolve({ id: String(id) }) })).status;
    expect(await ask(two)).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
    expect(await ask(one)).toBe(200);
    session.user = null;
    expect(await ask(one)).toBe(401);
  });

  it("zeigt die Auslastung nur für erlaubte Server", async () => {
    await access.addGrant({ userId: "github:2" }, "view", one);
    const status = async (id: unknown) => (await live(new Request("http://x/"), { params: Promise.resolve({ id: String(id) }) })).status;
    expect([await status(two), await status(9999), await status("x")]).toEqual([404, 404, 404]);
    expect(fetch).not.toHaveBeenCalled();
    expect(await status(one)).toBe(502);
    session.user = null;
    expect(await status(one)).toBe(401);
  });

  describe("wer Zugriffe verwaltet, kann sich nicht hocharbeiten", () => {
    beforeEach(async () => {
      await access.addGrant({ userId: "github:2" }, "manageAccess", null);
      await access.addGrant({ userId: "github:2" }, "deploy", one);
      await access.inviteUser("github:5", "Chef");
      await access.addMember((await role("Administrator")).id, "github:5");
    });
    const error = async (result: Promise<{ error?: string } | null>) => (await result)?.error;

    it("weder über Rechte noch über Rollen", async () => {
      const admin = (await role("Administrator")).id;
      const self = { userId: "github:2" };
      expect(await error(accessActions.setMembership(admin, "github:2", true, null))).toMatch(/selbst hast/);
      expect(await error(accessActions.grant(self, null, form({ action: "deploy", server: "all" })))).toMatch(/selbst hast/);
      expect(await error(accessActions.grant(self, null, form({ action: "managePlugins" })))).toMatch(/selbst hast/);
      expect(await error(accessActions.invite(null, form({ provider: "discord", account: "123456789012345678", role: String(admin) })))).toMatch(/selbst hast/);
      expect((await access.permissionsOf("github:2")).includes(ADMIN)).toBe(false);
      expect(await error(accessActions.grant({ userId: "github:5" }, null, form({ action: "deploy", server: String(one) })))).toBeUndefined();
    });

    it("und keine höheren Accounts entfernen", async () => {
      expect(await error(accessActions.removePerson("github:5", null))).toMatch(/selbst hast/);
      expect(await error(accessActions.setMembership((await role("Administrator")).id, "github:5", false, null))).toMatch(/selbst hast/);
      expect(await access.permissionsOf("github:5")).toEqual([ADMIN]);
    });

    it("ein unbekannter Server wird nicht zu allen Servern", async () => {
      signIn("github:1");
      for (const server of ["", "9999", "null", "ALL"]) {
        expect(await error(accessActions.grant({ userId: "github:5" }, null, form({ action: "restart", server })))).toBe("Keinen Server ausgewählt.");
      }
    });
  });

  it("lässt Zuordnungen zu Servern ohne Recht stehen", async () => {
    await access.addGrant({ userId: "github:2" }, "managePlugins", null);
    await access.addGrant({ userId: "github:2" }, "deploy", one);
    const plugin = await db.addPlugin(
      { source: "modrinth", ref: "p", asset_pattern: null, loaders: null, game_version: null, auto_update: true, stable_only: true },
      [one, two],
    );
    expect(await actions.savePluginServers(plugin, null, form({}))).toEqual({ ok: "Server gespeichert." });
    expect((await db.listAssignments()).map((entry) => entry.server_id)).toEqual([two]);
    // Eine andere Quelle würde auch auf Zwei landen
    expect(await actions.editPlugin(plugin, null, form({ source: "modrinth", ref: "boese" }))).toEqual(DENIED);
  });
});
