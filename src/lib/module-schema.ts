/** Tabellen der Module. Sie liegen hier, damit die Migration an einer Stelle läuft. */
export const MODULE_SCHEMA: string[] = [
  // Modul server-updater: Paper- bzw. Velocity-Stand pro Server
  `CREATE TABLE IF NOT EXISTS server_software (
    server_id       INT UNSIGNED NOT NULL PRIMARY KEY,
    project         VARCHAR(16)  NOT NULL,
    jar_name        VARCHAR(191) NOT NULL,
    auto_update     TINYINT(1)   NOT NULL DEFAULT 0,
    version         VARCHAR(64)  NULL,
    build           INT UNSIGNED NULL,
    verified_build  INT UNSIGNED NULL,
    skipped_build   INT UNSIGNED NULL,
    latest_build    INT UNSIGNED NULL,
    backup_uuid     CHAR(36) NULL,
    pending         TEXT NULL,
    last_error      TEXT NULL,
    checked_at      DATETIME NULL,
    CONSTRAINT server_software_server_fk FOREIGN KEY (server_id) REFERENCES servers (id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // Modul pr-server. external_id steht vor dem Anlegen fest und ist der Beweis, dass der Server von hier stammt.
  `CREATE TABLE IF NOT EXISTS pr_servers (
    id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    repo         VARCHAR(191) NOT NULL,
    pr_number    INT UNSIGNED NOT NULL,
    external_id  VARCHAR(64)  NOT NULL,
    panel_id     INT UNSIGNED NULL,
    server_id    INT UNSIGNED NULL,
    status       VARCHAR(16)  NOT NULL,
    title        VARCHAR(255) NOT NULL,
    author       VARCHAR(191) NOT NULL,
    head_sha     CHAR(40) NOT NULL,
    comment_id   BIGINT UNSIGNED NULL,
    address      VARCHAR(255) NULL,
    error        TEXT NULL,
    expires_at   DATETIME NULL,
    created_at   DATETIME NOT NULL,
    updated_at   DATETIME NOT NULL,
    UNIQUE KEY pr_servers_pr_unique (repo, pr_number),
    UNIQUE KEY pr_servers_external_unique (external_id),
    CONSTRAINT pr_servers_server_fk FOREIGN KEY (server_id) REFERENCES servers (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];
