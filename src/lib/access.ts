import { execute, query } from "./database";
import { ADMIN, toPermissions, type Grant } from "./permissions";
import { splitList } from "./util";

/** Accounts aus ALLOWED_USERS sind immer Administratoren. So kann sich niemand im Panel selbst aussperren. */
const owners = new Set(splitList(process.env.ALLOWED_USERS));
export const isOwner = (userId: string) => owners.has(userId);
export const ownerIds = () => [...owners];

export interface RoleRow {
  id: number;
  name: string;
  description: string | null;
  is_admin: number;
}

export interface AccessUserRow {
  /** provider:accountId */
  id: string;
  name: string;
  /** Im Panel freigegeben. Sonst ist es nur der gemerkte Name eines Accounts aus ALLOWED_USERS. */
  invited: number;
  last_login: string | null;
}

export interface GrantRow extends Grant {
  id: number;
  role_id: number | null;
  user_id: string | null;
}

export interface MemberRow {
  role_id: number;
  user_id: string;
}

// --- Anmeldung ---

export async function mayLogin(userId: string): Promise<boolean> {
  if (isOwner(userId)) return true;
  return (await query("SELECT 1 FROM access_users WHERE id = ? AND invited = 1", [userId])).length > 0;
}

export async function rememberLogin(userId: string, name: string): Promise<void> {
  await execute(
    `INSERT INTO access_users (id, name, invited, last_login) VALUES (?, ?, 0, UTC_TIMESTAMP())
     ON DUPLICATE KEY UPDATE name = VALUES(name), last_login = VALUES(last_login)`,
    [userId, name.slice(0, 191)],
  );
}

/** Alle wirksamen Rechte eines Accounts aus Rollen und Einzelrechten. */
export async function permissionsOf(userId: string): Promise<string[]> {
  if (isOwner(userId)) return [ADMIN];
  if (!(await mayLogin(userId))) return [];
  const [admin, grants] = await Promise.all([
    query("SELECT 1 FROM access_role_members m JOIN access_roles r ON r.id = m.role_id WHERE m.user_id = ? AND r.is_admin = 1", [
      userId,
    ]),
    query<Grant>(
      `SELECT action, server_id FROM access_grants
       WHERE user_id = ? OR role_id IN (SELECT role_id FROM access_role_members WHERE user_id = ?)`,
      [userId, userId],
    ),
  ]);
  return admin.length ? [ADMIN] : [...new Set(grants.flatMap(toPermissions))];
}

export async function permissionsOfRole(roleId: number): Promise<string[]> {
  if ((await getRole(roleId))?.is_admin) return [ADMIN];
  return (await query<Grant>("SELECT action, server_id FROM access_grants WHERE role_id = ?", [roleId])).flatMap(toPermissions);
}

// --- Rollen ---

export const listRoles = () => query<RoleRow>("SELECT * FROM access_roles ORDER BY is_admin DESC, name");
export const listMembers = () => query<MemberRow>("SELECT * FROM access_role_members");
export const listGrants = () => query<GrantRow>("SELECT * FROM access_grants ORDER BY id");

export async function getRole(id: number): Promise<RoleRow | null> {
  return (await query<RoleRow>("SELECT * FROM access_roles WHERE id = ?", [id]))[0] ?? null;
}

/** Gibt false zurück, wenn der Name schon vergeben ist. */
export async function createRole(name: string, description: string | null): Promise<boolean> {
  const result = await execute("INSERT IGNORE INTO access_roles (name, description) VALUES (?, ?)", [name, description]);
  return result.affectedRows > 0;
}

export async function deleteRole(id: number): Promise<void> {
  await execute("DELETE FROM access_roles WHERE id = ? AND is_admin = 0", [id]);
}

export async function addMember(roleId: number, userId: string): Promise<void> {
  await execute("INSERT IGNORE INTO access_role_members (role_id, user_id) VALUES (?, ?)", [roleId, userId]);
}

export async function removeMember(roleId: number, userId: string): Promise<void> {
  await execute("DELETE FROM access_role_members WHERE role_id = ? AND user_id = ?", [roleId, userId]);
}

// --- Personen ---

export const listAccessUsers = () => query<AccessUserRow>("SELECT * FROM access_users ORDER BY name");

export async function getInvitedUser(id: string): Promise<AccessUserRow | null> {
  return (await query<AccessUserRow>("SELECT * FROM access_users WHERE id = ? AND invited = 1", [id]))[0] ?? null;
}

export async function inviteUser(id: string, name: string): Promise<void> {
  await execute(
    "INSERT INTO access_users (id, name, invited) VALUES (?, ?, 1) ON DUPLICATE KEY UPDATE invited = 1",
    [id, name.slice(0, 191)],
  );
}

/** Rollen und Einzelrechte verschwinden über die Fremdschlüssel mit. */
export async function removeUser(id: string): Promise<void> {
  await execute("DELETE FROM access_users WHERE id = ?", [id]);
}

// --- Rechte ---

export type GrantOwner = { roleId: number } | { userId: string };

export async function addGrant(owner: GrantOwner, action: string, serverId: number | null): Promise<void> {
  const [column, value] = "roleId" in owner ? (["role_id", owner.roleId] as const) : (["user_id", owner.userId] as const);
  // Ein UNIQUE-Index hilft hier nicht, weil MySQL darin mehrere NULL zulässt
  const existing = await query(`SELECT 1 FROM access_grants WHERE ${column} = ? AND action = ? AND server_id <=> ?`, [
    value,
    action,
    serverId,
  ]);
  if (existing.length) return;
  await execute(`INSERT INTO access_grants (${column}, action, server_id) VALUES (?, ?, ?)`, [value, action, serverId]);
}

export async function getGrant(id: number): Promise<GrantRow | null> {
  return (await query<GrantRow>("SELECT * FROM access_grants WHERE id = ?", [id]))[0] ?? null;
}

export async function removeGrant(id: number): Promise<void> {
  await execute("DELETE FROM access_grants WHERE id = ?", [id]);
}
