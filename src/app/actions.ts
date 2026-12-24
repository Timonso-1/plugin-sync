"use server";

import { revalidatePath } from "next/cache";
import { audit } from "@/lib/audit";
import * as store from "@/lib/db";
import { removeFromServers, rollback, type ServerResult } from "@/lib/deploy";
import { adopt, findSuggestions } from "@/lib/detect";
import { readInstalled } from "@/lib/inventory";
import { isJarSummaries, previewUpload, type JarSummary, type ServerPreview } from "@/lib/precheck";
import { loadOverview } from "@/lib/server-overview";
import { listPelicanServers, power } from "@/lib/pelican";
import { authorize, authorizeOn, DENIED, requireUser } from "@/lib/session";
import type { Ability } from "@/lib/permissions";
import { enqueueUpdateCheck } from "@/lib/updater";
import { errorMessage, parseAddress, parseSourceRef, parseTime } from "@/lib/util";

export type FormState = { error?: string; ok?: string } | null;
export type DeployState = { error?: string; results?: ServerResult[] } | null;

function text(form: FormData, key: string): string {
  const value = form.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function ids(form: FormData, key: string): number[] {
  return form
    .getAll(key)
    .map(Number)
    .filter((value) => Number.isInteger(value));
}

function refreshAll() {
  revalidatePath("/", "layout");
}

// --- Hochladen ---

/** Vorschau für einen Upload. Ändert nichts und bekommt nur die Beschreibungen der JARs, nicht die Dateien. */
export async function previewDeploy(serverIds: number[], jars: JarSummary[]): Promise<{ error: string } | ServerPreview[]> {
  const user = await requireUser();
  if (!Array.isArray(serverIds) || !isJarSummaries(jars)) return { error: "Die JARs lassen sich nicht prüfen." };
  const servers = (await store.listServers()).filter((server) => serverIds.includes(server.id));
  if (servers.some((server) => !user.ability.canOn("deploy", server.id))) return DENIED;
  return Promise.all(
    servers.map(async (server): Promise<ServerPreview> => {
      try {
        const [installed, { software }] = await Promise.all([readInstalled(server), loadOverview(server)]);
        const label = software?.label ?? null;
        return { serverId: server.id, software: label, items: previewUpload(jars, installed, label) };
      } catch (error) {
        return { serverId: server.id, software: null, items: [], error: `Plugin-Ordner nicht lesbar: ${errorMessage(error)}` };
      }
    }),
  );
}

// --- Verlauf und Bestand ---

export async function rollbackBackup(backupId: number, _previous: FormState): Promise<FormState> {
  const user = await requireUser();
  try {
    const backup = await store.getBackup(backupId);
    const server = backup && (await store.getServer(backup.server_id));
    if (!backup || !server) return { error: "Dieses Backup gibt es nicht mehr." };
    if (!user.ability.canOn("rollback", server.id)) return DENIED;
    await audit(user, "deploy.rollback", `${backup.plugin_name} auf ${server.name} auf ${backup.version ?? "unbekannte Version"}`);
    const result = await rollback(backupId, Boolean(server.auto_restart));
    refreshAll();
    const [outcome] = result.outcomes;
    if (outcome.status === "error") return { error: outcome.message };
    if (result.error) return { error: `Zurückgesetzt, aber: ${result.error}` };
    return { ok: result.restarted ? "Zurückgesetzt, Server startet neu." : (result.notice ?? "Zurückgesetzt, Neustart nötig.") };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}

/** Entfernt ein Plugin von den ausgewählten Servern. Die JAR bleibt als Backup erhalten. */
export async function removeInstalled(pluginName: string, _previous: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const wanted = ids(form, "servers");
  const servers = (await store.listServers()).filter((server) => wanted.includes(server.id));
  if (!servers.length) return { error: "Kein Server ausgewählt." };
  if (servers.some((server) => !user.ability.canOn("remove", server.id))) return DENIED;
  await audit(user, "deploy.remove", `${pluginName} von ${servers.map((server) => server.name).join(", ")}`);
  const results = await removeFromServers(servers, pluginName);
  refreshAll();
  const errors = results.flatMap((result) => [
    ...result.outcomes.filter((outcome) => outcome.status === "error").map((outcome) => `${result.server}: ${outcome.message}`),
    ...(result.error ? [`${result.server}: ${result.error}`] : []),
  ]);
  if (errors.length) return { error: errors.join("; ") };
  return { ok: "Entfernt. Unter Verlauf, Alte Versionen lässt es sich zurückholen." };
}

/** Übernimmt auf Modrinth erkannte Plugins. Ermittelt sie neu, statt Angaben aus dem Browser zu vertrauen. */
export async function adoptDetected(keys: string[], _previous: FormState): Promise<FormState> {
  const user = await authorize("managePlugins");
  if (!user) return DENIED;
  try {
    // Übernehmen weist die Server zu und braucht dort deshalb das Recht zum Installieren
    const servers = user.ability.filter("deploy", await store.listServers());
    const installed = await Promise.all(
      servers.map(async (server) => ({ server, jars: await readInstalled(server).catch(() => []) })),
    );
    const suggestions = (await findSuggestions(installed, await store.listPlugins())).filter((entry) =>
      keys.includes(`${entry.projectId}:${entry.loader}`),
    );
    if (!suggestions.length) return { error: "Nichts zu übernehmen, bitte Seite neu laden." };
    await audit(user, "plugin.add", suggestions.map((entry) => entry.title).join(", "));
    await adopt(suggestions);
    refreshAll();
    return { ok: `${suggestions.length} übernommen, Auto-Update ist noch aus.` };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}

// --- Server ---

function pluginDir(form: FormData): string | null {
  const value = `/${text(form, "plugin_dir") || "plugins"}`.replace(/\/+/g, "/").replace(/(.)\/$/, "$1");
  return value === "/" || value.split("/").includes("..") ? null : value;
}

export async function addServer(_previous: FormState, form: FormData): Promise<FormState> {
  const user = await authorize("manageServers");
  if (!user) return DENIED;
  const name = text(form, "name");
  const pelicanId = text(form, "pelican_id");
  if (!name || !pelicanId) return { error: "Name und Pelican-ID sind Pflicht." };
  if (!/^[\w-]+$/.test(pelicanId)) return { error: "Die Pelican-ID besteht nur aus Buchstaben, Ziffern und Bindestrichen." };
  const directory = pluginDir(form);
  if (!directory) return { error: "Ungültiger Plugin-Ordner." };
  if ((await store.listServers()).some((server) => server.pelican_id === pelicanId)) {
    return { error: "Dieser Server ist bereits angelegt." };
  }
  await audit(user, "server.add", name);
  await store.addServer(name, pelicanId, directory);
  refreshAll();
  return { ok: `${name} hinzugefügt.` };
}

/** Name und ID kommen erneut aus Pelican, nicht aus dem Browser. */
export async function importServer(pelicanId: string, _previous: FormState): Promise<FormState> {
  const user = await authorize("manageServers");
  if (!user) return DENIED;
  try {
    const server = (await listPelicanServers()).find((entry) => entry.identifier === pelicanId);
    if (!server) return { error: "Diesen Server gibt es in Pelican nicht mehr." };
    if ((await store.listServers()).some((entry) => entry.pelican_id === pelicanId)) {
      return { error: "Dieser Server ist bereits angelegt." };
    }
    await audit(user, "server.add", server.name);
    await store.addServer(server.name, pelicanId, "/plugins");
    refreshAll();
    return { ok: `${server.name} übernommen.` };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}

export async function editServer(id: number, _previous: FormState, form: FormData): Promise<FormState> {
  const user = await authorizeOn("edit", id);
  if (!user) return DENIED;
  const name = text(form, "name");
  const directory = pluginDir(form);
  if (!name) return { error: "Der Name fehlt." };
  if (!directory) return { error: "Ungültiger Plugin-Ordner." };
  const start = parseTime(text(form, "window_start"));
  const end = parseTime(text(form, "window_end"));
  if (start === undefined || end === undefined) return { error: "Uhrzeiten als HH:MM angeben." };
  if ((start === null) !== (end === null)) return { error: "Für die erlaubte Uhrzeit Beginn und Ende angeben." };
  if (start !== null && start === end) return { error: "Beginn und Ende der erlaubten Uhrzeit sind gleich." };
  const ping = text(form, "ping_address");
  if (ping && !parseAddress(ping)) return { error: "Adresse für die Spielerabfrage als host:port angeben." };
  await audit(user, "server.edit", name);
  await store.updateServer(id, {
    name,
    plugin_dir: directory,
    auto_restart: form.get("auto_restart") === "on",
    start_check: form.get("start_check") === "on",
    canary: form.get("canary") === "on",
    window_start: start,
    window_end: end,
    only_empty: form.get("only_empty") === "on",
    ping_address: ping || null,
  });
  refreshAll();
  return { ok: "Gespeichert." };
}

export async function restartServer(id: number, _previous: FormState): Promise<FormState> {
  const user = await authorizeOn("restart", id);
  if (!user) return DENIED;
  try {
    const server = await store.getServer(id);
    if (!server) return { error: "Server nicht gefunden." };
    await audit(user, "server.restart", server.name);
    await power(server.pelican_id, "restart");
    refreshAll();
    return { ok: "Neustart ausgelöst." };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}

export async function removeServer(id: number, _previous: FormState): Promise<FormState> {
  const user = await authorize("manageServers");
  if (!user) return DENIED;
  const server = await store.getServer(id);
  if (!server) return { error: "Server nicht gefunden." };
  await audit(user, "server.remove", server.name);
  await store.deleteServer(id);
  refreshAll();
  return { ok: `${server.name} entfernt.` };
}

// --- Plugins ---

const PLUGIN_GONE = "Plugin nicht gefunden.";
const pluginLabel = (plugin: store.PluginRow) => plugin.name ?? plugin.ref;
const findPlugin = async (id: number) => (await store.listPlugins()).find((entry) => entry.id === id);

/** Eine Quelle bestimmt, welcher Code auf den Servern landet. Ändern darf sie nur, wer dort auch installieren darf. */
const canDeployTo = (ability: Ability, serverIds: number[]) => serverIds.every((serverId) => ability.canOn("deploy", serverId));
const assignedServers = async (pluginId: number) =>
  (await store.listAssignments()).filter((entry) => entry.plugin_id === pluginId).map((entry) => entry.server_id);

type PluginInput = Omit<store.NewPlugin, "auto_update">;

function parsePlugin(form: FormData): { plugin: PluginInput } | { error: string } {
  const source = text(form, "source");
  if (source !== "github" && source !== "modrinth" && source !== "hangar") return { error: "Unbekannte Quelle." };
  const ref = parseSourceRef(source, text(form, "ref"));
  if (!ref) {
    return {
      error:
        source === "github"
          ? "GitHub-Repo als owner/repo oder URL angeben."
          : `Slug oder Projekt-URL von ${source === "modrinth" ? "Modrinth" : "Hangar"} angeben.`,
    };
  }
  const assetPattern = text(form, "asset_pattern");
  try {
    new RegExp(assetPattern);
  } catch (error) {
    return { error: `Ungültiger Regex: ${errorMessage(error)}` };
  }
  return {
    plugin: {
      source,
      ref,
      asset_pattern: source === "github" ? assetPattern || null : null,
      loaders: source !== "github" ? text(form, "loaders") || null : null,
      game_version: source !== "github" ? text(form, "game_version") || null : null,
      stable_only: form.get("stable_only") === "on",
    },
  };
}

export async function addPlugin(_previous: FormState, form: FormData): Promise<FormState> {
  const user = await authorize("managePlugins");
  if (!user) return DENIED;
  const parsed = parsePlugin(form);
  if ("error" in parsed) return parsed;
  const servers = ids(form, "servers");
  if (!canDeployTo(user.ability, servers)) return DENIED;
  await audit(user, "plugin.add", parsed.plugin.ref);
  await store.addPlugin({ ...parsed.plugin, auto_update: form.get("auto_update") === "on" }, servers);
  refreshAll();
  return { ok: `${parsed.plugin.ref} hinzugefügt. Die Version erscheint nach der ersten Prüfung.` };
}

export async function editPlugin(id: number, _previous: FormState, form: FormData): Promise<FormState> {
  const user = await authorize("managePlugins");
  if (!user) return DENIED;
  if (!canDeployTo(user.ability, await assignedServers(id))) return DENIED;
  const parsed = parsePlugin(form);
  if ("error" in parsed) return parsed;
  try {
    await audit(user, "plugin.edit", parsed.plugin.ref);
    await store.updatePlugin(id, parsed.plugin);
  } catch (error) {
    return { error: errorMessage(error) };
  }
  refreshAll();
  return { ok: "Gespeichert. Der nächste Check vergleicht neu mit der Quelle." };
}

/** Rollt die neueste Version sofort überall aus, ohne Stufen, Wartungsfenster und Auto-Update. */
export async function updatePluginNow(id: number, _previous: FormState): Promise<FormState> {
  const user = await requireUser();
  const targets = await assignedServers(id);
  if (!targets.length || !canDeployTo(user.ability, targets)) return DENIED;
  const plugin = await findPlugin(id);
  if (!plugin) return { error: PLUGIN_GONE };
  await audit(user, "plugin.update", pluginLabel(plugin));
  const created = await enqueueUpdateCheck({ pluginIds: [id], force: true }, `${pluginLabel(plugin)} aktualisieren`);
  refreshAll();
  return { ok: created ? "Läuft, Details unter Verlauf, Hintergrund." : "Ist schon eingeplant." };
}

export async function savePluginServers(id: number, _previous: FormState, form: FormData): Promise<FormState> {
  const user = await authorize("managePlugins");
  if (!user) return DENIED;
  const plugin = await findPlugin(id);
  if (!plugin) return { error: PLUGIN_GONE };
  const before = await assignedServers(id);
  // Server ohne Recht zum Installieren stehen nicht im Dialog und behalten ihre Zuordnung
  const hidden = before.filter((entry) => !user.ability.canOn("deploy", entry));
  const after = [...new Set([...hidden, ...ids(form, "servers")])];
  // Nur Änderungen brauchen das Recht, andere Zuordnungen bleiben unberührt
  const changed = [...before.filter((entry) => !after.includes(entry)), ...after.filter((entry) => !before.includes(entry))];
  if (!canDeployTo(user.ability, changed)) return DENIED;
  await audit(user, "plugin.edit", `${pluginLabel(plugin)}, Server geändert`);
  await store.setPluginServers(id, after);
  refreshAll();
  return { ok: "Server gespeichert." };
}

export async function toggleAutoUpdate(id: number, enabled: boolean, _previous: FormState): Promise<FormState> {
  const user = await authorize("managePlugins");
  if (!user) return DENIED;
  if (!canDeployTo(user.ability, await assignedServers(id))) return DENIED;
  const plugin = await findPlugin(id);
  if (!plugin) return { error: PLUGIN_GONE };
  await audit(user, "plugin.edit", `${pluginLabel(plugin)}, Auto-Update ${enabled ? "an" : "aus"}`);
  await store.setAutoUpdate(id, enabled);
  refreshAll();
  return { ok: `Auto-Update für ${pluginLabel(plugin)} ist ${enabled ? "an" : "aus"}.` };
}

export async function removePlugin(id: number, _previous: FormState): Promise<FormState> {
  const user = await authorize("managePlugins");
  if (!user) return DENIED;
  const plugin = await findPlugin(id);
  if (!plugin) return { error: PLUGIN_GONE };
  await audit(user, "plugin.remove", pluginLabel(plugin));
  await store.deletePlugin(id);
  refreshAll();
  return { ok: `${pluginLabel(plugin)} entfernt.` };
}

export async function checkUpdates(_previous: FormState): Promise<FormState> {
  const user = await authorize("managePlugins");
  if (!user) return DENIED;
  await audit(user, "plugin.update", "Alle Plugins");
  const created = await enqueueUpdateCheck();
  refreshAll();
  return { ok: created ? "Check läuft, Details unter Verlauf, Hintergrund." : "Ein Check ist schon eingeplant." };
}
