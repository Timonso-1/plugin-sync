import mysql, { type Pool, type PoolConnection, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";

import { createHash } from "node:crypto";
import { ACCESS_SCHEMA, seedRoles } from "./access-schema";
import { MODULE_SCHEMA } from "./module-schema";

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

const JOB_SCHEMA = [
  // Aufgaben für den Worker. dedupe_key ist nur gesetzt, solange die Aufgabe wartet.
  `CREATE TABLE IF NOT EXISTS jobs (
    id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    type          VARCHAR(64)  NOT NULL,
    title         VARCHAR(255) NOT NULL,
    payload       TEXT NOT NULL,
    status        VARCHAR(16)  NOT NULL DEFAULT 'queued',
    lock_key      VARCHAR(191) NULL,
    dedupe_key    VARCHAR(191) NULL,
    attempts      INT UNSIGNED NOT NULL DEFAULT 0,
    max_attempts  INT UNSIGNED NOT NULL DEFAULT 1,
    timeout_ms    INT UNSIGNED NOT NULL,
    run_after     DATETIME NOT NULL,
    error         TEXT NULL,
    created_at    DATETIME NOT NULL,
    started_at    DATETIME NULL,
    finished_at   DATETIME NULL,
    UNIQUE KEY jobs_dedupe_unique (dedupe_key),
    KEY jobs_status_index (status, run_after)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS job_logs (
    id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    job_id      INT UNSIGNED NOT NULL,
    level       VARCHAR(8) NOT NULL,
    message     TEXT NOT NULL,
    created_at  DATETIME NOT NULL,
    KEY job_logs_job_index (job_id, id),
    CONSTRAINT job_logs_job_fk FOREIGN KEY (job_id) REFERENCES jobs (id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // Ausgetauschte Plugins, deren Start noch nicht bestätigt ist
  `CREATE TABLE IF NOT EXISTS start_checks (
    server_id    INT UNSIGNED NOT NULL,
    plugin_name  VARCHAR(191) NOT NULL,
    version      VARCHAR(191) NULL,
    file_name    VARCHAR(255) NOT NULL,
    replaced     TINYINT(1) NOT NULL,
    backup_id    INT UNSIGNED NULL,
    restarted    TINYINT(1) NOT NULL,
    was_running  TINYINT(1) NOT NULL,
    created_at   DATETIME NOT NULL,
    PRIMARY KEY (server_id, plugin_name),
    CONSTRAINT start_checks_server_fk FOREIGN KEY (server_id) REFERENCES servers (id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // Alte Fassungen von Configs. Der Inhalt liegt nur auf dem Server, er kann Passwörter enthalten.
  `CREATE TABLE IF NOT EXISTS config_backups (
    id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    server_id    INT UNSIGNED NOT NULL,
    path         VARCHAR(400) NOT NULL,
    backup_name  VARCHAR(255) NOT NULL,
    actor_name   VARCHAR(191) NOT NULL,
    created_at   DATETIME NOT NULL,
    KEY config_backups_server_index (server_id, id),
    CONSTRAINT config_backups_server_fk FOREIGN KEY (server_id) REFERENCES servers (id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // Wer im Panel was ausgelöst hat
  `CREATE TABLE IF NOT EXISTS audit_log (
    id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    actor       VARCHAR(191) NOT NULL,
    actor_name  VARCHAR(191) NOT NULL,
    action      VARCHAR(48)  NOT NULL,
    target      VARCHAR(500) NULL,
    created_at  DATETIME NOT NULL,
    KEY audit_log_created_at_index (created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS settings (
    name   VARCHAR(64) NOT NULL PRIMARY KEY,
    value  MEDIUMTEXT NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

/** Spalten, die nach der ersten Version dazugekommen sind. MySQL kennt kein ADD COLUMN IF NOT EXISTS. */
const ADDED_COLUMNS: [table: string, column: string, definition: string][] = [
  ["servers", "auto_restart", "TINYINT(1) NOT NULL DEFAULT 1"],
  ["plugins", "latest_version", "VARCHAR(191) NULL"],
  ["plugin_servers", "installed_version", "VARCHAR(191) NULL"],
  ["plugin_servers", "skipped_version", "VARCHAR(191) NULL"],
  // Version, mit der dieser Server nachweislich sauber gestartet ist
  ["plugin_servers", "verified_version", "VARCHAR(191) NULL"],
  ["plugins", "latest_changelog", "MEDIUMTEXT NULL"],
  ["plugins", "latest_url", "VARCHAR(500) NULL"],
  // 'pr' sind vom Modul PR-Testserver angelegte Server, sie erscheinen nicht unter den eigenen Servern
  ["servers", "kind", "VARCHAR(16) NOT NULL DEFAULT 'managed'"],
  ["servers", "start_check", "TINYINT(1) NOT NULL DEFAULT 1"],
  ["servers", "canary", "TINYINT(1) NOT NULL DEFAULT 0"],
  ["servers", "window_start", "CHAR(5) NULL"],
  ["servers", "window_end", "CHAR(5) NULL"],
  ["servers", "only_empty", "TINYINT(1) NOT NULL DEFAULT 0"],
  ["servers", "ping_address", "VARCHAR(255) NULL"],
  ["deployments", "action", "VARCHAR(16) NOT NULL DEFAULT 'deploy'"],
];

const globalForDb = globalThis as unknown as { pluginSyncPool?: Pool; pluginSyncReady?: Promise<void> };

/** Sperren gelten in MySQL serverweit, deshalb steckt die Datenbank im Namen. Erlaubt sind höchstens 64 Zeichen. */
export function lockName(key: string): string {
  return `pluginsync:${createHash("sha256").update(`${process.env.DATABASE_URL}|${key}`).digest("hex").slice(0, 40)}`;
}

export function createPool(connectionLimit = 10): Pool {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL ist nicht gesetzt (mysql://user:passwort@host:3306/datenbank)");
  return mysql.createPool({
    uri: url,
    connectionLimit,
    timezone: "Z",
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: false,
    // Objekte als Parameter würden sonst zu SQL wie `spalte` = wert
    stringifyObjects: true,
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
    const [[lock]] = await connection.query<RowDataPacket[]>("SELECT GET_LOCK(?, 30) AS ok", [lockName("migrate")]);
    if (Number(lock.ok) !== 1) throw new Error("Migration läuft bereits in einer anderen Instanz");
    try {
      for (const statement of [...SCHEMA, ...JOB_SCHEMA, ...MODULE_SCHEMA, ...ACCESS_SCHEMA]) await connection.query(statement);
      for (const [table, column, definition] of ADDED_COLUMNS) {
        const [found] = await connection.query<RowDataPacket[]>(
          `SELECT 1 FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
          [table, column],
        );
        if (!found.length) await connection.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      }
      // Früher ein ENUM. Als VARCHAR braucht eine weitere Quelle keine Schemaänderung mehr.
      const [enumSource] = await connection.query<RowDataPacket[]>(
        `SELECT 1 FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'plugins' AND COLUMN_NAME = 'source' AND DATA_TYPE = 'enum'`,
      );
      if (enumSource.length) await connection.query("ALTER TABLE plugins MODIFY source VARCHAR(20) NOT NULL");
      await seedRoles(connection);
    } finally {
      await connection.query("SELECT RELEASE_LOCK(?)", [lockName("migrate")]);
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
export function ready(): Promise<void> {
  globalForDb.pluginSyncReady ??= migrate().catch((error) => {
    globalForDb.pluginSyncReady = undefined;
    throw error;
  });
  return globalForDb.pluginSyncReady;
}

export type Param = string | number | boolean | null;

export async function query<T>(sql: string, params: Param[] = []): Promise<T[]> {
  await ready();
  const [rows] = await pool().query<RowDataPacket[]>(sql, params);
  return rows as unknown as T[];
}

export async function execute(sql: string, params: Param[] = [], connection?: PoolConnection): Promise<ResultSetHeader> {
  await ready();
  const [result] = await (connection ?? pool()).query<ResultSetHeader>(sql, params);
  return result;
}

export async function transaction(work: (connection: PoolConnection) => Promise<void>): Promise<void> {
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

