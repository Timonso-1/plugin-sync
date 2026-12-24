"use server";

import { revalidatePath } from "next/cache";
import * as access from "@/lib/access";
import { audit } from "@/lib/audit";
import { listServers } from "@/lib/db";
import { GLOBAL_ACTIONS, isGlobalAction, isServerAction, SERVER_ACTIONS, toPermissions } from "@/lib/permissions";
import { authorize, DENIED } from "@/lib/session";
import { errorMessage } from "@/lib/util";
import type { FormState } from "./actions";

const TOO_MUCH = { error: "Das geht nur mit Rechten, die du selbst hast." };
const GONE = { error: "Gibt es nicht mehr, bitte Seite neu laden." };
const text = (form: FormData, key: string) => String(form.get(key) ?? "").trim();
const refreshAll = () => revalidatePath("/", "layout");

// --- Rollen ---

export async function addRole(_previous: FormState, form: FormData): Promise<FormState> {
  const user = await authorize("manageAccess");
  if (!user) return DENIED;
  const name = text(form, "name");
  if (!name || name.length > 64) return { error: "Der Name braucht 1 bis 64 Zeichen." };
  if (!(await access.createRole(name, text(form, "description").slice(0, 255) || null))) {
    return { error: "Diese Rolle gibt es schon." };
  }
  await audit(user, "access.role.add", name);
  refreshAll();
  return { ok: `${name} angelegt. Klick sie an, um Rechte zu vergeben.` };
}

export async function removeRole(roleId: number, _previous: FormState): Promise<FormState> {
  const user = await authorize("manageAccess");
  if (!user) return DENIED;
  const role = await access.getRole(roleId);
  if (!role) return GONE;
  if (role.is_admin) return { error: "Die Administrator-Rolle lässt sich nicht löschen." };
  if (!user.ability.coversAll(await access.permissionsOfRole(role.id))) return TOO_MUCH;
  await audit(user, "access.role.remove", role.name);
  await access.deleteRole(role.id);
  refreshAll();
  return { ok: `${role.name} gelöscht.` };
}

export async function setMembership(roleId: number, userId: string, member: boolean, _previous: FormState): Promise<FormState> {
  const user = await authorize("manageAccess");
  if (!user) return DENIED;
  const [role, person] = [await access.getRole(roleId), await access.getInvitedUser(userId)];
  if (!role || !person) return GONE;
  if (!user.ability.coversAll(await access.permissionsOfRole(role.id))) return TOO_MUCH;
  await audit(user, member ? "access.member.add" : "access.member.remove", `${role.name}, ${person.name}`);
  if (member) await access.addMember(role.id, person.id);
  else await access.removeMember(role.id, person.id);
  refreshAll();
  return { ok: member ? `${person.name} hat jetzt die Rolle ${role.name}.` : `${person.name} hat die Rolle ${role.name} nicht mehr.` };
}

export async function addMemberTo(roleId: number, previous: FormState, form: FormData): Promise<FormState> {
  const userId = text(form, "user");
  if (!userId) return { error: "Niemanden ausgewählt." };
  return setMembership(roleId, userId, true, previous);
}

// --- Rechte ---

export async function grant(owner: access.GrantOwner, _previous: FormState, form: FormData): Promise<FormState> {
  const user = await authorize("manageAccess");
  if (!user) return DENIED;
  // owner kommt aus dem Browser und wird deshalb neu aufgelöst
  const role = "roleId" in owner ? await access.getRole(Number(owner.roleId)) : null;
  const person = "userId" in owner ? await access.getInvitedUser(String(owner.userId)) : null;
  if (!role && !person) return GONE;
  if (role?.is_admin) return { error: "Administratoren dürfen ohnehin alles." };

  const action = text(form, "action");
  const target = text(form, "server");
  let serverId: number | null = null;
  let label: string;
  if (isGlobalAction(action)) {
    label = GLOBAL_ACTIONS[action];
  } else if (isServerAction(action)) {
    const server = (await listServers()).find((entry) => String(entry.id) === target);
    // Nur das ausdrückliche "all" gilt für alle Server, ein unbekannter Wert nie
    if (!server && target !== "all") return { error: "Keinen Server ausgewählt." };
    serverId = server?.id ?? null;
    label = `${SERVER_ACTIONS[action]} auf ${server ? server.name : "allen Servern"}`;
  } else {
    return { error: "Unbekanntes Recht." };
  }

  if (!user.ability.coversAll(toPermissions({ action, server_id: serverId }))) return TOO_MUCH;
  await audit(user, "access.grant.add", `${(role ?? person)!.name}: ${label}`);
  await access.addGrant(role ? { roleId: role.id } : { userId: person!.id }, action, serverId);
  refreshAll();
  return { ok: "Recht vergeben." };
}

export async function revoke(grantId: number, _previous: FormState): Promise<FormState> {
  const user = await authorize("manageAccess");
  if (!user) return DENIED;
  const row = await access.getGrant(grantId);
  if (!row) return GONE;
  if (!user.ability.coversAll(toPermissions(row))) return TOO_MUCH;
  const name = row.role_id ? (await access.getRole(row.role_id))?.name : row.user_id;
  await audit(user, "access.grant.remove", `${name}: ${row.action}${row.server_id ? ` auf Server ${row.server_id}` : ""}`);
  await access.removeGrant(row.id);
  refreshAll();
  return { ok: "Recht entzogen." };
}

// --- Personen ---

export async function invite(_previous: FormState, form: FormData): Promise<FormState> {
  const user = await authorize("manageAccess");
  if (!user) return DENIED;
  try {
    const person = await resolveAccount(text(form, "provider"), text(form, "account"), text(form, "name"));
    if ("error" in person) return person;
    if (access.isOwner(person.id)) return { error: "Dieser Account ist über ALLOWED_USERS schon Administrator." };
    if (await access.getInvitedUser(person.id)) return { error: "Diese Person ist schon freigegeben." };

    const roleId = Number(text(form, "role"));
    const role = roleId ? await access.getRole(roleId) : null;
    if (roleId && !role) return GONE;
    if (role && !user.ability.coversAll(await access.permissionsOfRole(role.id))) return TOO_MUCH;

    await audit(user, "access.user.add", `${person.name} (${person.id})${role ? `, Rolle ${role.name}` : ""}`);
    await access.inviteUser(person.id, person.name);
    if (role) await access.addMember(role.id, person.id);
    refreshAll();
    return { ok: `${person.name} kann sich jetzt anmelden.` };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}

export async function removePerson(userId: string, _previous: FormState): Promise<FormState> {
  const user = await authorize("manageAccess");
  if (!user) return DENIED;
  const person = await access.getInvitedUser(userId);
  if (!person) return GONE;
  if (!user.ability.coversAll(await access.permissionsOf(person.id))) return TOO_MUCH;
  await audit(user, "access.user.remove", `${person.name} (${person.id})`);
  await access.removeUser(person.id);
  refreshAll();
  return { ok: `${person.name} hat keinen Zugang mehr.` };
}

/** Bei GitHub reicht der Name. Gespeichert wird die ID, denn ein Name lässt sich ändern und neu vergeben. */
async function resolveAccount(
  provider: string,
  account: string,
  label: string,
): Promise<{ id: string; name: string } | { error: string }> {
  if (provider === "discord") {
    if (!/^\d{17,20}$/.test(account)) return { error: "Die Discord-ID besteht aus 17 bis 20 Ziffern." };
    return { id: `discord:${account}`, name: label || `Discord ${account}` };
  }
  if (provider !== "github") return { error: "Unbekannter Anbieter." };
  if (!/^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i.test(account)) return { error: "Das ist kein gültiger GitHub-Name." };
  const response = await fetch(`https://api.github.com/users/${account}`, {
    headers: {
      accept: "application/vnd.github+json",
      ...(process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 404) return { error: `Auf GitHub gibt es ${account} nicht.` };
  if (!response.ok) return { error: `GitHub antwortet mit HTTP ${response.status}.` };
  const user = (await response.json()) as { id: number; login: string };
  return { id: `github:${user.id}`, name: label || user.login };
}
