import type { PoolConnection, RowDataPacket } from "mysql2/promise";

const TABLE = "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci";

export const ACCESS_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS access_users (
    id          VARCHAR(191) NOT NULL PRIMARY KEY,
    name        VARCHAR(191) NOT NULL,
    invited     TINYINT(1) NOT NULL DEFAULT 0,
    last_login  DATETIME NULL
  ) ${TABLE}`,

  `CREATE TABLE IF NOT EXISTS access_roles (
    id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name         VARCHAR(64) NOT NULL,
    description  VARCHAR(255) NULL,
    is_admin     TINYINT(1) NOT NULL DEFAULT 0,
    UNIQUE KEY access_roles_name_unique (name)
  ) ${TABLE}`,

  `CREATE TABLE IF NOT EXISTS access_role_members (
    role_id  INT UNSIGNED NOT NULL,
    user_id  VARCHAR(191) NOT NULL,
    PRIMARY KEY (role_id, user_id),
    CONSTRAINT access_members_role_fk FOREIGN KEY (role_id) REFERENCES access_roles (id) ON DELETE CASCADE,
    CONSTRAINT access_members_user_fk FOREIGN KEY (user_id) REFERENCES access_users (id) ON DELETE CASCADE
  ) ${TABLE}`,

  // Gehört entweder einer Rolle oder einer Person. server_id NULL heißt alle Server, deshalb muss ein
  // gelöschter Server das Recht mitnehmen. ON DELETE SET NULL würde es auf alle Server ausweiten.
  `CREATE TABLE IF NOT EXISTS access_grants (
    id         INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    role_id    INT UNSIGNED NULL,
    user_id    VARCHAR(191) NULL,
    action     VARCHAR(32) NOT NULL,
    server_id  INT UNSIGNED NULL,
    CONSTRAINT access_grants_role_fk FOREIGN KEY (role_id) REFERENCES access_roles (id) ON DELETE CASCADE,
    CONSTRAINT access_grants_user_fk FOREIGN KEY (user_id) REFERENCES access_users (id) ON DELETE CASCADE,
    CONSTRAINT access_grants_server_fk FOREIGN KEY (server_id) REFERENCES servers (id) ON DELETE CASCADE
  ) ${TABLE}`,
];

const DEFAULT_ROLES = [
  { name: "Administrator", description: "Darf alles, auch Zugriffe verwalten", admin: true, actions: [] },
  {
    name: "Deployer",
    description: "Installiert Plugins, setzt sie zurück und startet Server neu",
    admin: false,
    actions: ["view", "deploy", "rollback", "restart"],
  },
  { name: "Zuschauer", description: "Sieht alle Server, ändert nichts", admin: false, actions: ["view"] },
];

/** Legt die Startrollen genau einmal an. Gelöschte kommen nicht wieder. */
export async function seedRoles(connection: PoolConnection): Promise<void> {
  const [seeded] = await connection.query<RowDataPacket[]>("SELECT 1 FROM settings WHERE name = 'access-seeded'");
  if (seeded.length) return;
  for (const role of DEFAULT_ROLES) {
    await connection.query("INSERT IGNORE INTO access_roles (name, description, is_admin) VALUES (?, ?, ?)", [
      role.name,
      role.description,
      role.admin ? 1 : 0,
    ]);
    for (const action of role.actions) {
      await connection.query("INSERT INTO access_grants (role_id, action) SELECT id, ? FROM access_roles WHERE name = ?", [
        action,
        role.name,
      ]);
    }
  }
  await connection.query("INSERT IGNORE INTO settings (name, value) VALUES ('access-seeded', 'true')");
}
