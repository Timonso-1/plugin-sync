import type { PoolConnection } from "mysql2/promise";
import { execute, query, transaction, type Param } from "./database";

export { ping } from "./database";

export type PluginSource = "github" | "modrinth" | "hangar";

export interface ServerRow {
  id: number;
  name: string;
  pelican_id: string;
  plugin_dir: string;
  auto_restart: number;
  kind: "managed" | "pr";
  /** Nach einem Austausch prüfen, ob der Server sauber startet, und sonst zurückrollen. */
  start_check: number;
  /** Testserver: bekommt automatische Updates zuerst. */
  canary: number;
  /** Zeitfenster für automatische Updates als "HH:MM", beide leer bedeutet jederzeit. */
  window_start: string | null;
  window_end: string | null;
  only_empty: number;
  /** host:port für die Spielerabfrage, falls die Adresse aus Pelican von hier nicht erreichbar ist. */
  ping_address: string | null;
}

export interface PluginRow {
  id: number;
  source: PluginSource;
  ref: string;
  asset_pattern: string | null;
  loaders: string | null;
  game_version: string | null;
  name: string | null;
  /** Version, die zuletzt auf mindestens einen Server ausgerollt wurde. */
  current_version: string | null;
  /** Neueste Version der Quelle beim letzten Check. */
  latest_version: string | null;
  latest_changelog: string | null;
  latest_url: string | null;
  auto_update: number;
  stable_only: number;
  last_checked: string | null;
  last_error: string | null;
}

export interface DeploymentRow {
  id: number;
  server_id: number | null;
  server_name: string;
  plugin_name: string;
  version: string | null;
  file_name: string | null;
  removed: string | null;
  status: "success" | "skipped" | "error";
  message: string | null;
  trigger: "manual" | "auto";
  action: "deploy" | "rollback" | "remove";
  created_at: string;
}

export interface AssignmentRow {
  plugin_id: number;
  server_id: number;
  installed_version: string | null;
  /** Nach einem Rollback: diese Version nicht erneut automatisch ausrollen. */
  skipped_version: string | null;
  verified_version: string | null;
}

export interface BackupRow {
  id: number;
  server_id: number;
  plugin_name: string;
  version: string | null;
  file_name: string;
  backup_name: string;
  created_at: string;
}

export interface NewPlugin {
  source: PluginSource;
  ref: string;
  asset_pattern: string | null;
  loaders: string | null;
  game_version: string | null;
  auto_update: boolean;
  stable_only: boolean;
}

// --- Server ---

export function listServers(): Promise<ServerRow[]> {
  return query<ServerRow>("SELECT * FROM servers WHERE kind = 'managed' ORDER BY name");
}

export async function addServer(name: string, pelicanId: string, pluginDir: string): Promise<void> {
  await execute("INSERT IGNORE INTO servers (name, pelican_id, plugin_dir) VALUES (?, ?, ?)", [name, pelicanId, pluginDir]);
}

export async function getServer(id: number): Promise<ServerRow | null> {
  return (await query<ServerRow>("SELECT * FROM servers WHERE id = ?", [id]))[0] ?? null;
}

export type ServerSettings = Pick<
  ServerRow,
  "name" | "plugin_dir" | "window_start" | "window_end" | "ping_address"
> & { auto_restart: boolean; start_check: boolean; canary: boolean; only_empty: boolean };

export async function updateServer(id: number, settings: ServerSettings): Promise<void> {
  await execute(
    `UPDATE servers SET name = ?, plugin_dir = ?, auto_restart = ?, start_check = ?, canary = ?,
       window_start = ?, window_end = ?, only_empty = ?, ping_address = ? WHERE id = ? AND kind = 'managed'`,
    [
      settings.name,
      settings.plugin_dir,
      settings.auto_restart ? 1 : 0,
      settings.start_check ? 1 : 0,
      settings.canary ? 1 : 0,
      settings.window_start,
      settings.window_end,
      settings.only_empty ? 1 : 0,
      settings.ping_address,
      id,
    ],
  );
}

export async function deleteServer(id: number): Promise<void> {
  await execute("DELETE FROM servers WHERE id = ? AND kind = 'managed'", [id]);
}

// --- Plugins ---

export function listPlugins(): Promise<PluginRow[]> {
  return query<PluginRow>("SELECT * FROM plugins ORDER BY COALESCE(name, ref)");
}

async function writePluginServers(connection: PoolConnection, pluginId: number, serverIds: number[]): Promise<void> {
  // Bestehende Zuordnungen bleiben stehen, sonst ginge der Versionsstand pro Server verloren
  if (serverIds.length) {
    const marks = serverIds.map(() => "?").join(", ");
    await execute(
      `DELETE FROM plugin_servers WHERE plugin_id = ? AND server_id NOT IN (${marks})`,
      [pluginId, ...serverIds],
      connection,
    );
  } else {
    await execute("DELETE FROM plugin_servers WHERE plugin_id = ?", [pluginId], connection);
  }
  for (const serverId of serverIds) {
    await execute("INSERT IGNORE INTO plugin_servers (plugin_id, server_id) VALUES (?, ?)", [pluginId, serverId], connection);
  }
}

export async function addPlugin(plugin: NewPlugin, serverIds: number[]): Promise<number> {
  let id = 0;
  await transaction(async (connection) => {
    const result = await execute(
      `INSERT INTO plugins (source, ref, asset_pattern, loaders, game_version, auto_update, stable_only)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        plugin.source,
        plugin.ref,
        plugin.asset_pattern,
        plugin.loaders,
        plugin.game_version,
        plugin.auto_update ? 1 : 0,
        plugin.stable_only ? 1 : 0,
      ],
      connection,
    );
    id = result.insertId;
    await writePluginServers(connection, id, serverIds);
  });
  return id;
}

export function setPluginServers(pluginId: number, serverIds: number[]): Promise<void> {
  return transaction((connection) => writePluginServers(connection, pluginId, serverIds));
}

export function listAssignments(): Promise<AssignmentRow[]> {
  return query<AssignmentRow>("SELECT * FROM plugin_servers");
}

/** Ändert Quelle oder Filter. Der Versionsstand wird verworfen, weil er zur alten Quelle gehört. */
export function updatePlugin(id: number, plugin: Omit<NewPlugin, "auto_update">): Promise<void> {
  return transaction(async (connection) => {
    const result = await execute(
      `UPDATE plugins SET source = ?, ref = ?, asset_pattern = ?, loaders = ?, game_version = ?, stable_only = ?,
         latest_version = NULL, latest_changelog = NULL, latest_url = NULL, last_error = NULL WHERE id = ?`,
      [
        plugin.source,
        plugin.ref,
        plugin.asset_pattern,
        plugin.loaders,
        plugin.game_version,
        plugin.stable_only ? 1 : 0,
        id,
      ],
      connection,
    );
    if (!result.affectedRows) throw new Error("Plugin nicht gefunden");
    await execute(
      "UPDATE plugin_servers SET installed_version = NULL, skipped_version = NULL, verified_version = NULL WHERE plugin_id = ?",
      [id],
      connection,
    );
  });
}

export async function deletePlugin(id: number): Promise<void> {
  await execute("DELETE FROM plugins WHERE id = ?", [id]);
}

export async function setAutoUpdate(id: number, enabled: boolean): Promise<void> {
  await execute("UPDATE plugins SET auto_update = ? WHERE id = ?", [enabled ? 1 : 0, id]);
}

export async function markChecked(id: number, error: string | null): Promise<void> {
  await execute("UPDATE plugins SET last_checked = UTC_TIMESTAMP(), last_error = ? WHERE id = ?", [error, id]);
}

export async function setLatestRelease(
  id: number,
  release: { version: string; changelog: string | null; url: string | null },
): Promise<void> {
  await execute("UPDATE plugins SET latest_version = ?, latest_changelog = ?, latest_url = ? WHERE id = ?", [
    release.version,
    release.changelog?.slice(0, 20_000) ?? null,
    release.url && release.url.length <= 500 ? release.url : null,
    id,
  ]);
}

/** verified: Diese Version lief dort schon vorher oder soll ohne Startprüfung als gut gelten. */
export async function markInstalled(
  pluginId: number,
  serverId: number,
  name: string,
  version: string,
  verified = false,
): Promise<void> {
  await execute("UPDATE plugins SET name = ?, current_version = ? WHERE id = ?", [name, version, pluginId]);
  await execute(
    `UPDATE plugin_servers SET installed_version = ?, skipped_version = NULL, verified_version = ?
     WHERE plugin_id = ? AND server_id = ?`,
    [version, verified ? version : null, pluginId, serverId],
  );
}

/** Der Server ist mit der installierten Version sauber gestartet. Gibt die betroffenen Plugins zurück. */
export async function markVerified(serverId: number, pluginName: string): Promise<number[]> {
  const rows = await query<{ plugin_id: number }>(
    `SELECT ps.plugin_id FROM plugin_servers ps JOIN plugins p ON p.id = ps.plugin_id
     WHERE ps.server_id = ? AND p.name = ? AND ps.installed_version IS NOT NULL`,
    [serverId, pluginName],
  );
  for (const row of rows) {
    await execute("UPDATE plugin_servers SET verified_version = installed_version WHERE plugin_id = ? AND server_id = ?", [
      row.plugin_id,
      serverId,
    ]);
  }
  return rows.map((row) => row.plugin_id);
}

/** Nach dem Entfernen vom Server darf das Auto-Update das Plugin dort nicht wieder installieren. */
export async function unassignByName(serverId: number, pluginName: string): Promise<void> {
  await execute(
    "DELETE ps FROM plugin_servers ps JOIN plugins p ON p.id = ps.plugin_id WHERE ps.server_id = ? AND p.name = ?",
    [serverId, pluginName],
  );
}

/** Hält nach einem Rollback fest, welche Version auf diesem Server nicht automatisch wiederkommen soll. */
export async function markRolledBack(serverId: number, pluginName: string, version: string | null): Promise<void> {
  const rows = await query<AssignmentRow & { latest_version: string | null }>(
    `SELECT ps.*, p.latest_version FROM plugin_servers ps JOIN plugins p ON p.id = ps.plugin_id
     WHERE ps.server_id = ? AND p.name = ?`,
    [serverId, pluginName],
  );
  for (const row of rows) {
    // Beim zweiten Rollback in Folge muss die ursprünglich übersprungene Version gesperrt bleiben
    const alreadySkipped = row.skipped_version !== null && row.skipped_version === row.latest_version;
    const skipped = alreadySkipped ? row.skipped_version : (row.installed_version ?? row.latest_version);
    await execute(
      "UPDATE plugin_servers SET skipped_version = ?, installed_version = ?, verified_version = NULL WHERE plugin_id = ? AND server_id = ?",
      [skipped, version, row.plugin_id, serverId],
    );
  }
}

// --- Deployments ---

export async function logDeployment(entry: Omit<DeploymentRow, "id" | "created_at">): Promise<void> {
  await execute(
    `INSERT INTO deployments (server_id, server_name, plugin_name, version, file_name, removed, status, message, \`trigger\`, action, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
    [
      entry.server_id,
      entry.server_name,
      entry.plugin_name,
      entry.version,
      entry.file_name,
      entry.removed,
      entry.status,
      entry.message,
      entry.trigger,
      entry.action,
    ],
  );
}

/** IDs der sichtbaren Server, null bedeutet ohne Einschränkung. */
export type Scope = number[] | null;

function inScope(column: string, scope: Scope): { sql: string; params: Param[] } {
  if (scope === null) return { sql: "TRUE", params: [] };
  if (!scope.length) return { sql: "FALSE", params: [] };
  return { sql: `${column} IN (${scope.map(() => "?").join(", ")})`, params: scope };
}

export interface DeploymentFilter {
  /** Absichtlich Pflicht, damit die Einschränkung nirgends vergessen wird. */
  scope: Scope;
  serverId?: number;
  status?: DeploymentRow["status"];
  search?: string;
  plugin?: string;
}

function deploymentWhere(filter: DeploymentFilter): { sql: string; params: Param[] } {
  const scope = inScope("server_id", filter.scope);
  const parts: string[] = [scope.sql];
  const params: Param[] = [...scope.params];
  if (filter.serverId) {
    parts.push("server_id = ?");
    params.push(filter.serverId);
  }
  if (filter.status) {
    parts.push("status = ?");
    params.push(filter.status);
  }
  if (filter.plugin) {
    parts.push("plugin_name = ?");
    params.push(filter.plugin);
  }
  if (filter.search) {
    parts.push("LOCATE(?, plugin_name) > 0");
    params.push(filter.search);
  }
  return { sql: `WHERE ${parts.join(" AND ")}`, params };
}

export function listDeployments(filter: DeploymentFilter, limit: number, offset = 0): Promise<DeploymentRow[]> {
  const where = deploymentWhere(filter);
  return query<DeploymentRow>(`SELECT * FROM deployments ${where.sql} ORDER BY id DESC LIMIT ? OFFSET ?`, [
    ...where.params,
    limit,
    offset,
  ]);
}

export async function countDeployments(filter: DeploymentFilter): Promise<number> {
  const where = deploymentWhere(filter);
  const [row] = await query<{ total: number }>(`SELECT COUNT(*) AS total FROM deployments ${where.sql}`, where.params);
  return Number(row.total);
}

// --- Backups ---

export async function addBackup(entry: Omit<BackupRow, "id" | "created_at">): Promise<number> {
  const result = await execute(
    `INSERT INTO backups (server_id, plugin_name, version, file_name, backup_name, created_at)
     VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
    [entry.server_id, entry.plugin_name, entry.version, entry.file_name, entry.backup_name],
  );
  return result.insertId;
}

/** Neueste zuerst. */
export function listBackups(serverId?: number, pluginName?: string): Promise<BackupRow[]> {
  if (serverId === undefined) return query<BackupRow>("SELECT b.* FROM backups b JOIN servers s ON s.id = b.server_id AND s.kind = 'managed' ORDER BY b.id DESC");
  if (pluginName === undefined) {
    return query<BackupRow>("SELECT * FROM backups WHERE server_id = ? ORDER BY id DESC", [serverId]);
  }
  return query<BackupRow>("SELECT * FROM backups WHERE server_id = ? AND plugin_name = ? ORDER BY id DESC", [
    serverId,
    pluginName,
  ]);
}

export async function getBackup(id: number): Promise<BackupRow | null> {
  return (await query<BackupRow>("SELECT * FROM backups WHERE id = ?", [id]))[0] ?? null;
}

export async function deleteBackup(id: number): Promise<void> {
  await execute("DELETE FROM backups WHERE id = ?", [id]);
}

// --- Startprüfung ---

export interface StartCheckRow {
  server_id: number;
  plugin_name: string;
  version: string | null;
  file_name: string;
  /** Es gab vorher eine andere JAR dieses Plugins. */
  replaced: number;
  backup_id: number | null;
  /** PluginSync hat den Neustart selbst ausgelöst, der Start wird also jetzt erwartet. */
  restarted: number;
  /** Der Server lief vorher laut Pelican. Sonst ist "startet nicht" kein Beleg gegen das Plugin. */
  was_running: number;
  created_at: string;
}

export async function saveStartCheck(row: Omit<StartCheckRow, "created_at">): Promise<void> {
  await execute(
    `REPLACE INTO start_checks
       (server_id, plugin_name, version, file_name, replaced, backup_id, restarted, was_running, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
    [
      row.server_id,
      row.plugin_name,
      row.version,
      row.file_name,
      row.replaced,
      row.backup_id,
      row.restarted,
      row.was_running,
    ],
  );
}

export function listStartChecks(serverId?: number): Promise<StartCheckRow[]> {
  return serverId === undefined
    ? query<StartCheckRow>("SELECT * FROM start_checks")
    : query<StartCheckRow>("SELECT * FROM start_checks WHERE server_id = ?", [serverId]);
}

export async function deleteStartCheck(serverId: number, pluginName: string): Promise<void> {
  await execute("DELETE FROM start_checks WHERE server_id = ? AND plugin_name = ?", [serverId, pluginName]);
}

/** Der angekündigte Neustart kam nicht zustande, geprüft wird dann beim nächsten Start. */
export async function clearRestartFlag(serverId: number): Promise<void> {
  await execute("UPDATE start_checks SET restarted = 0 WHERE server_id = ?", [serverId]);
}

// --- Einstellungen ---

export async function readSetting(name: string): Promise<unknown> {
  const [row] = await query<{ value: string }>("SELECT value FROM settings WHERE name = ?", [name]);
  return row ? JSON.parse(row.value) : null;
}

export async function writeSetting(name: string, value: unknown): Promise<void> {
  await execute("INSERT INTO settings (name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)", [
    name,
    JSON.stringify(value),
  ]);
}

// --- JAR-Cache ---

export interface JarCacheRow {
  path_hash: string;
  fingerprint: string;
  meta: string;
}

export function readJarCache(serverId: number): Promise<JarCacheRow[]> {
  return query<JarCacheRow>("SELECT path_hash, fingerprint, meta FROM jar_cache WHERE server_id = ?", [serverId]);
}

export async function writeJarCache(serverId: number, row: JarCacheRow): Promise<void> {
  await execute(
    `INSERT INTO jar_cache (server_id, path_hash, fingerprint, meta) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE fingerprint = VALUES(fingerprint), meta = VALUES(meta)`,
    [serverId, row.path_hash, row.fingerprint, row.meta],
  );
}

export async function deleteJarCache(serverId: number, pathHashes: string[]): Promise<void> {
  if (!pathHashes.length) return;
  const marks = pathHashes.map(() => "?").join(", ");
  await execute(`DELETE FROM jar_cache WHERE server_id = ? AND path_hash IN (${marks})`, [serverId, ...pathHashes]);
}

// --- Dashboard ---

export interface DashboardStats {
  servers: number;
  plugins: number;
  autoUpdate: number;
  deploysToday: number;
  errors24h: number;
  lastCheck: string | null;
  updatesAvailable: number;
}

export async function dashboardStats(scope: Scope): Promise<DashboardStats> {
  const servers = inScope("id", scope);
  const runs = inScope("server_id", scope);
  const assigned = inScope("ps.server_id", scope);
  const [row] = await query<Record<string, number> & { last_check: string | null }>(
    `SELECT
       (SELECT COUNT(*) FROM servers WHERE kind = 'managed' AND ${servers.sql}) AS servers,
       (SELECT COUNT(DISTINCT p.id) FROM plugins p LEFT JOIN plugin_servers ps ON ps.plugin_id = p.id WHERE ${assigned.sql}) AS plugins,
       (SELECT COUNT(DISTINCT p.id) FROM plugins p LEFT JOIN plugin_servers ps ON ps.plugin_id = p.id
         WHERE p.auto_update = 1 AND ${assigned.sql}) AS auto_update,
       (SELECT COUNT(*) FROM deployments WHERE status = 'success' AND created_at >= UTC_DATE() AND ${runs.sql}) AS deploys_today,
       (SELECT COUNT(*) FROM deployments
         WHERE status = 'error' AND created_at >= UTC_TIMESTAMP() - INTERVAL 1 DAY AND ${runs.sql}) AS errors_24h,
       (SELECT MAX(last_checked) FROM plugins) AS last_check,
       (SELECT COUNT(DISTINCT p.id) FROM plugins p JOIN plugin_servers ps ON ps.plugin_id = p.id
         WHERE p.latest_version IS NOT NULL AND NOT (ps.installed_version <=> p.latest_version) AND ${assigned.sql}) AS updates`,
    [servers, assigned, assigned, runs, runs, assigned].flatMap((part) => part.params),
  );
  return {
    servers: Number(row.servers),
    plugins: Number(row.plugins),
    autoUpdate: Number(row.auto_update),
    deploysToday: Number(row.deploys_today),
    errors24h: Number(row.errors_24h),
    lastCheck: row.last_check,
    updatesAvailable: Number(row.updates),
  };
}

export interface DailyActivity {
  /** YYYY-MM-DD in UTC */
  day: string;
  success: number;
  error: number;
}

/** Aktionen pro Tag, auch Tage ohne Aktion. Der letzte Eintrag ist heute. */
export async function dailyActivity(scope: Scope, days: number): Promise<DailyActivity[]> {
  const where = inScope("server_id", scope);
  const rows = await query<{ day: string; success: number; error: number }>(
    `SELECT DATE_FORMAT(created_at, '%Y-%m-%d') AS day, SUM(status = 'success') AS success, SUM(status = 'error') AS error
     FROM deployments WHERE created_at >= UTC_DATE() - INTERVAL ? DAY AND ${where.sql} GROUP BY day`,
    [days - 1, ...where.params],
  );
  const byDay = new Map(rows.map((row) => [row.day, row]));
  return Array.from({ length: days }, (_, index) => {
    const day = new Date(Date.now() - (days - 1 - index) * 86_400_000).toISOString().slice(0, 10);
    const row = byDay.get(day);
    return { day, success: Number(row?.success ?? 0), error: Number(row?.error ?? 0) };
  });
}

export interface AutoRevert {
  plugin: string;
  /** "error", wenn auch das Zurücksetzen scheiterte. */
  status: DeploymentRow["status"];
  message: string | null;
}

/** Plugins, die auf einem Server seit einem Zeitpunkt automatisch zurückgesetzt oder wieder entfernt wurden. */
export function listAutoReverts(serverId: number, since: string): Promise<AutoRevert[]> {
  return query<AutoRevert>(
    `SELECT plugin_name AS plugin, status, message FROM deployments WHERE server_id = ? AND \`trigger\` = 'auto'
       AND action IN ('rollback', 'remove') AND created_at >= ? ORDER BY id`,
    [serverId, since],
  );
}

// --- Gesicherte Configs ---

export interface ConfigBackupRow {
  id: number;
  server_id: number;
  path: string;
  backup_name: string;
  actor_name: string;
  created_at: string;
}

export async function addConfigBackup(backup: Omit<ConfigBackupRow, "id" | "created_at">): Promise<void> {
  await execute("INSERT INTO config_backups (server_id, path, backup_name, actor_name, created_at) VALUES (?, ?, ?, ?, UTC_TIMESTAMP())", [
    backup.server_id,
    backup.path,
    backup.backup_name,
    backup.actor_name.slice(0, 191),
  ]);
}

/** Neueste zuerst. BINARY, weil Pfade auf dem Server Groß- und Kleinschreibung unterscheiden. */
export function listConfigBackups(serverId: number, path: string): Promise<ConfigBackupRow[]> {
  return query<ConfigBackupRow>("SELECT * FROM config_backups WHERE server_id = ? AND BINARY path = BINARY ? ORDER BY id DESC", [serverId, path]);
}

export async function getConfigBackup(id: number): Promise<ConfigBackupRow | null> {
  return (await query<ConfigBackupRow>("SELECT * FROM config_backups WHERE id = ?", [id]))[0] ?? null;
}

export async function deleteConfigBackup(id: number): Promise<void> {
  await execute("DELETE FROM config_backups WHERE id = ?", [id]);
}
