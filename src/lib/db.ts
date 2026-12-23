import mysql, { type Pool, type PoolConnection, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";

/**
 * MySQL/MariaDB-Zugriff über einen Connection-Pool.
 * Zeiten werden als UTC gespeichert und als String "YYYY-MM-DD HH:MM:SS" gelesen.
 */

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS servers (
    id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name        VARCHAR(191) NOT NULL,
    pelican_id  VARCHAR(64)  NOT NULL,
    plugin_dir  VARCHAR(255) NOT NULL DEFAULT '/plugins',
    UNIQUE KEY servers_pelican_id_unique (pelican_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS plugins (
    id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    source           ENUM('github', 'modrinth') NOT NULL,
    ref              VARCHAR(191) NOT NULL,
    asset_pattern    VARCHAR(255) NULL,
    loaders          VARCHAR(191) NULL,
    game_version     VARCHAR(191) NULL,
    name             VARCHAR(191) NULL,
    current_version  VARCHAR(191) NULL,
    auto_update      TINYINT(1) NOT NULL DEFAULT 1,
    stable_only      TINYINT(1) NOT NULL DEFAULT 1,
    last_checked     DATETIME NULL,
    last_error       TEXT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS plugin_servers (
    plugin_id  INT UNSIGNED NOT NULL,
    server_id  INT UNSIGNED NOT NULL,
    PRIMARY KEY (plugin_id, server_id),
    CONSTRAINT plugin_servers_plugin_fk FOREIGN KEY (plugin_id) REFERENCES plugins (id) ON DELETE CASCADE,
    CONSTRAINT plugin_servers_server_fk FOREIGN KEY (server_id) REFERENCES servers (id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS deployments (
    id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    server_id    INT UNSIGNED NULL,
    server_name  VARCHAR(191) NOT NULL,
    plugin_name  VARCHAR(191) NOT NULL,
    version      VARCHAR(191) NULL,
    file_name    VARCHAR(255) NULL,
    removed      TEXT NULL,
    status       ENUM('success', 'skipped', 'error') NOT NULL,
    message      TEXT NULL,
    \`trigger\`    ENUM('manual', 'auto') NOT NULL,
    created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY deployments_created_at_index (created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // Ersetzte JARs, die auf dem Server im Backup-Ordner liegen
  `CREATE TABLE IF NOT EXISTS backups (
    id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    server_id    INT UNSIGNED NOT NULL,
    plugin_name  VARCHAR(191) NOT NULL,
    version      VARCHAR(191) NULL,
    file_name    VARCHAR(255) NOT NULL,
    backup_name  VARCHAR(255) NOT NULL,
    created_at   DATETIME NOT NULL,
    KEY backups_server_plugin_index (server_id, plugin_name),
    CONSTRAINT backups_server_fk FOREIGN KEY (server_id) REFERENCES servers (id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // Gelesene Metadaten installierter JARs, damit nicht jede Datei bei jedem Deploy geladen werden muss
  `CREATE TABLE IF NOT EXISTS jar_cache (
    server_id    INT UNSIGNED NOT NULL,
    path_hash    CHAR(64) NOT NULL,
    fingerprint  VARCHAR(191) NOT NULL,
    meta         TEXT NOT NULL,
    PRIMARY KEY (server_id, path_hash),
    CONSTRAINT jar_cache_server_fk FOREIGN KEY (server_id) REFERENCES servers (id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

/** Spalten, die nach der ersten Version dazugekommen sind. MySQL kennt kein ADD COLUMN IF NOT EXISTS. */
const ADDED_COLUMNS: [table: string, column: string, definition: string][] = [
  ["servers", "auto_restart", "TINYINT(1) NOT NULL DEFAULT 1"],
  ["plugins", "latest_version", "VARCHAR(191) NULL"],
  ["plugin_servers", "installed_version", "VARCHAR(191) NULL"],
  ["plugin_servers", "skipped_version", "VARCHAR(191) NULL"],
];

const globalForDb = globalThis as unknown as { pluginSyncPool?: Pool; pluginSyncReady?: Promise<void> };

function createPool(): Pool {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL ist nicht gesetzt (mysql://user:passwort@host:3306/datenbank)");
  return mysql.createPool({
    uri: url,
    connectionLimit: 10,
    timezone: "Z",
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: false,
  });
}

function pool(): Pool {
  return (globalForDb.pluginSyncPool ??= createPool());
}

async function migrate(): Promise<void> {
  const connection = await pool().getConnection();
  try {
    await connection.query("SET time_zone = '+00:00'");
    // Verhindert, dass zwei gleichzeitig startende Instanzen dieselbe Spalte anlegen
    const [[lock]] = await connection.query<RowDataPacket[]>("SELECT GET_LOCK('pluginsync_migrate', 30) AS ok");
    if (Number(lock.ok) !== 1) throw new Error("Migration läuft bereits in einer anderen Instanz");
    try {
      for (const statement of SCHEMA) await connection.query(statement);
      for (const [table, column, definition] of ADDED_COLUMNS) {
        const [found] = await connection.query<RowDataPacket[]>(
          `SELECT 1 FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
          [table, column],
        );
        if (!found.length) await connection.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      }
    } finally {
      await connection.query("SELECT RELEASE_LOCK('pluginsync_migrate')");
    }
  } finally {
    connection.release();
  }
}

/** Einfache Erreichbarkeitsprüfung für den Healthcheck. */
export async function ping(): Promise<void> {
  await query("SELECT 1");
}

/** Legt beim ersten Zugriff die Tabellen an. Schlägt die Migration fehl, wird beim nächsten Aufruf erneut versucht. */
function ready(): Promise<void> {
  globalForDb.pluginSyncReady ??= migrate().catch((error) => {
    globalForDb.pluginSyncReady = undefined;
    throw error;
  });
  return globalForDb.pluginSyncReady;
}

type Param = string | number | boolean | null;

async function query<T>(sql: string, params: Param[] = []): Promise<T[]> {
  await ready();
  const [rows] = await pool().query<RowDataPacket[]>(sql, params);
  return rows as unknown as T[];
}

async function execute(sql: string, params: Param[] = [], connection?: PoolConnection): Promise<ResultSetHeader> {
  await ready();
  const [result] = await (connection ?? pool()).query<ResultSetHeader>(sql, params);
  return result;
}

async function transaction(work: (connection: PoolConnection) => Promise<void>): Promise<void> {
  await ready();
  const connection = await pool().getConnection();
  try {
    await connection.beginTransaction();
    await work(connection);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export type PluginSource = "github" | "modrinth";

export interface ServerRow {
  id: number;
  name: string;
  pelican_id: string;
  plugin_dir: string;
  auto_restart: number;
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
  created_at: string;
}

export interface AssignmentRow {
  plugin_id: number;
  server_id: number;
  installed_version: string | null;
  /** Nach einem Rollback: diese Version nicht erneut automatisch ausrollen. */
  skipped_version: string | null;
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
  return query<ServerRow>("SELECT * FROM servers ORDER BY name");
}

export async function addServer(name: string, pelicanId: string, pluginDir: string): Promise<void> {
  await execute("INSERT IGNORE INTO servers (name, pelican_id, plugin_dir) VALUES (?, ?, ?)", [name, pelicanId, pluginDir]);
}

export async function getServer(id: number): Promise<ServerRow | null> {
  return (await query<ServerRow>("SELECT * FROM servers WHERE id = ?", [id]))[0] ?? null;
}

export async function updateServer(id: number, name: string, pluginDir: string, autoRestart: boolean): Promise<void> {
  await execute("UPDATE servers SET name = ?, plugin_dir = ?, auto_restart = ? WHERE id = ?", [
    name,
    pluginDir,
    autoRestart ? 1 : 0,
    id,
  ]);
}

export async function deleteServer(id: number): Promise<void> {
  await execute("DELETE FROM servers WHERE id = ?", [id]);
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

export function addPlugin(plugin: NewPlugin, serverIds: number[]): Promise<void> {
  return transaction(async (connection) => {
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
    await writePluginServers(connection, result.insertId, serverIds);
  });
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
         latest_version = NULL, last_error = NULL WHERE id = ?`,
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
      "UPDATE plugin_servers SET installed_version = NULL, skipped_version = NULL WHERE plugin_id = ?",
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

export async function setLatestVersion(id: number, version: string): Promise<void> {
  await execute("UPDATE plugins SET latest_version = ? WHERE id = ?", [version, id]);
}

export async function markInstalled(pluginId: number, serverId: number, name: string, version: string): Promise<void> {
  await execute("UPDATE plugins SET name = ?, current_version = ? WHERE id = ?", [name, version, pluginId]);
  await execute(
    "UPDATE plugin_servers SET installed_version = ?, skipped_version = NULL WHERE plugin_id = ? AND server_id = ?",
    [version, pluginId, serverId],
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
      "UPDATE plugin_servers SET skipped_version = ?, installed_version = ? WHERE plugin_id = ? AND server_id = ?",
      [skipped, version, row.plugin_id, serverId],
    );
  }
}

// --- Deployments ---

export async function logDeployment(entry: Omit<DeploymentRow, "id" | "created_at">): Promise<void> {
  await execute(
    `INSERT INTO deployments (server_id, server_name, plugin_name, version, file_name, removed, status, message, \`trigger\`, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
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
    ],
  );
}

export interface DeploymentFilter {
  serverId?: number;
  status?: DeploymentRow["status"];
  search?: string;
}

function deploymentWhere(filter: DeploymentFilter): { sql: string; params: Param[] } {
  const parts: string[] = [];
  const params: Param[] = [];
  if (filter.serverId) {
    parts.push("server_id = ?");
    params.push(filter.serverId);
  }
  if (filter.status) {
    parts.push("status = ?");
    params.push(filter.status);
  }
  if (filter.search) {
    parts.push("LOCATE(?, plugin_name) > 0");
    params.push(filter.search);
  }
  return { sql: parts.length ? `WHERE ${parts.join(" AND ")}` : "", params };
}

export function listDeployments(limit: number, offset = 0, filter: DeploymentFilter = {}): Promise<DeploymentRow[]> {
  const where = deploymentWhere(filter);
  return query<DeploymentRow>(`SELECT * FROM deployments ${where.sql} ORDER BY id DESC LIMIT ? OFFSET ?`, [
    ...where.params,
    limit,
    offset,
  ]);
}

export async function countDeployments(filter: DeploymentFilter = {}): Promise<number> {
  const where = deploymentWhere(filter);
  const [row] = await query<{ total: number }>(`SELECT COUNT(*) AS total FROM deployments ${where.sql}`, where.params);
  return Number(row.total);
}

// --- Backups ---

export async function addBackup(entry: Omit<BackupRow, "id" | "created_at">): Promise<void> {
  await execute(
    `INSERT INTO backups (server_id, plugin_name, version, file_name, backup_name, created_at)
     VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
    [entry.server_id, entry.plugin_name, entry.version, entry.file_name, entry.backup_name],
  );
}

/** Neueste zuerst. */
export function listBackups(serverId?: number, pluginName?: string): Promise<BackupRow[]> {
  if (serverId === undefined) return query<BackupRow>("SELECT * FROM backups ORDER BY id DESC");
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

export async function dashboardStats(): Promise<DashboardStats> {
  const [row] = await query<{
    servers: number;
    plugins: number;
    auto_update: number;
    deploys_today: number;
    errors_24h: number;
    last_check: string | null;
    updates: number;
  }>(
    `SELECT
       (SELECT COUNT(*) FROM servers) AS servers,
       (SELECT COUNT(*) FROM plugins) AS plugins,
       (SELECT COUNT(*) FROM plugins WHERE auto_update = 1) AS auto_update,
       (SELECT COUNT(*) FROM deployments WHERE status = 'success' AND created_at >= UTC_DATE()) AS deploys_today,
       (SELECT COUNT(*) FROM deployments WHERE status = 'error' AND created_at >= UTC_TIMESTAMP() - INTERVAL 1 DAY) AS errors_24h,
       (SELECT MAX(last_checked) FROM plugins) AS last_check,
       (SELECT COUNT(DISTINCT p.id) FROM plugins p JOIN plugin_servers ps ON ps.plugin_id = p.id
         WHERE p.latest_version IS NOT NULL AND NOT (ps.installed_version <=> p.latest_version)) AS updates`,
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

export function pluginsWithErrors(): Promise<PluginRow[]> {
  return query<PluginRow>("SELECT * FROM plugins WHERE last_error IS NOT NULL ORDER BY COALESCE(name, ref)");
}
