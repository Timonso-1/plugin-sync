"use server";

import { revalidatePath } from "next/cache";
import * as store from "@/lib/db";
import { deployToServers, rollback, type JarPackage, type ServerResult } from "@/lib/deploy";
import { readPluginMeta } from "@/lib/jar";
import { power } from "@/lib/pelican";
import { requireUser } from "@/lib/session";
import { runUpdateCheck, type UpdateSummary } from "@/lib/updater";
import { errorMessage, parseSourceRef, safeJarName } from "@/lib/util";

export type FormState = { error?: string; ok?: string } | null;
export type DeployState = { error?: string; results?: ServerResult[] } | null;
export type UpdateState = { error?: string; summary?: UpdateSummary } | null;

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

// --- Deploy ---

export async function deployUpload(_previous: DeployState, form: FormData): Promise<DeployState> {
  await requireUser();

  const files = form.getAll("jars").filter((entry): entry is File => entry instanceof File && entry.size > 0);
  const serverIds = ids(form, "servers");
  if (!files.length) return { error: "Keine JAR ausgewählt." };
  if (!serverIds.length) return { error: "Kein Server ausgewählt." };

  const jars: JarPackage[] = [];
  for (const file of files) {
    const fileName = safeJarName(file.name);
    if (!fileName) return { error: `${file.name}: kein gültiger JAR-Dateiname.` };
    const data = Buffer.from(await file.arrayBuffer());
    const meta = await readPluginMeta(data);
    if (!meta) return { error: `${file.name}: keine plugin.yml, paper-plugin.yml oder velocity-plugin.json gefunden.` };
    if (jars.some((jar) => jar.meta.name.toLowerCase() === meta.name.toLowerCase())) {
      return { error: `Plugin "${meta.name}" ist mehrfach ausgewählt.` };
    }
    if (jars.some((jar) => jar.fileName === fileName)) return { error: `Dateiname "${fileName}" ist doppelt.` };
    jars.push({ meta, fileName, data });
  }

  const servers = (await store.listServers()).filter((server) => serverIds.includes(server.id));
  const results = await deployToServers(servers, jars, { restart: form.get("restart") === "on", trigger: "manual" });

  refreshAll();
  return { results };
}

export async function rollbackBackup(backupId: number, _previous: FormState): Promise<FormState> {
  await requireUser();
  try {
    const backup = await store.getBackup(backupId);
    const server = backup && (await store.getServer(backup.server_id));
    const result = await rollback(backupId, Boolean(server?.auto_restart));
    refreshAll();
    const [outcome] = result.outcomes;
    if (outcome.status === "error") return { error: outcome.message };
    if (result.error) return { error: `Zurückgesetzt, aber: ${result.error}` };
    return { ok: result.restarted ? "Zurückgesetzt, Server startet neu." : (result.notice ?? "Zurückgesetzt, Neustart nötig.") };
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
  await requireUser();
  const name = text(form, "name");
  const pelicanId = text(form, "pelican_id");
  if (!name || !pelicanId) return { error: "Name und Pelican-ID sind Pflicht." };
  if (!/^[\w-]+$/.test(pelicanId)) return { error: "Die Pelican-ID besteht nur aus Buchstaben, Ziffern und Bindestrichen." };
  const directory = pluginDir(form);
  if (!directory) return { error: "Ungültiger Plugin-Ordner." };
  if ((await store.listServers()).some((server) => server.pelican_id === pelicanId)) {
    return { error: "Dieser Server ist bereits angelegt." };
  }
  await store.addServer(name, pelicanId, directory);
  refreshAll();
  return { ok: `${name} hinzugefügt.` };
}

export async function importServer(name: string, pelicanId: string) {
  await requireUser();
  await store.addServer(name, pelicanId, "/plugins");
  refreshAll();
}

export async function editServer(id: number, _previous: FormState, form: FormData): Promise<FormState> {
  await requireUser();
  const name = text(form, "name");
  const directory = pluginDir(form);
  if (!name) return { error: "Der Name fehlt." };
  if (!directory) return { error: "Ungültiger Plugin-Ordner." };
  await store.updateServer(id, name, directory, form.get("auto_restart") === "on");
  refreshAll();
  return { ok: "Gespeichert." };
}

export async function restartServer(id: number, _previous: FormState): Promise<FormState> {
  await requireUser();
  try {
    const server = await store.getServer(id);
    if (!server) return { error: "Server nicht gefunden." };
    await power(server.pelican_id, "restart");
    refreshAll();
    return { ok: "Neustart ausgelöst." };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}

export async function removeServer(id: number) {
  await requireUser();
  await store.deleteServer(id);
  refreshAll();
}

// --- Plugins ---

type PluginInput = Omit<store.NewPlugin, "auto_update">;

function parsePlugin(form: FormData): { plugin: PluginInput } | { error: string } {
  const source = text(form, "source");
  if (source !== "github" && source !== "modrinth") return { error: "Unbekannte Quelle." };
  const ref = parseSourceRef(source, text(form, "ref"));
  if (!ref) {
    return {
      error: source === "github" ? "GitHub-Repo als owner/repo oder URL angeben." : "Modrinth-Slug oder Projekt-URL angeben.",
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
      loaders: source === "modrinth" ? text(form, "loaders") || null : null,
      game_version: source === "modrinth" ? text(form, "game_version") || null : null,
      stable_only: form.get("stable_only") === "on",
    },
  };
}

export async function addPlugin(_previous: FormState, form: FormData): Promise<FormState> {
  await requireUser();
  const parsed = parsePlugin(form);
  if ("error" in parsed) return parsed;
  await store.addPlugin({ ...parsed.plugin, auto_update: form.get("auto_update") === "on" }, ids(form, "servers"));
  refreshAll();
  return { ok: `${parsed.plugin.ref} hinzugefügt. Die Version erscheint nach der ersten Prüfung.` };
}

export async function editPlugin(id: number, _previous: FormState, form: FormData): Promise<FormState> {
  await requireUser();
  const parsed = parsePlugin(form);
  if ("error" in parsed) return parsed;
  try {
    await store.updatePlugin(id, parsed.plugin);
  } catch (error) {
    return { error: errorMessage(error) };
  }
  refreshAll();
  return { ok: "Gespeichert. Der nächste Check vergleicht neu mit der Quelle." };
}

/** Rollt die neueste Version sofort aus, auch ohne Auto-Update oder nach einem Rollback. */
export async function updatePluginNow(id: number, _previous: FormState): Promise<FormState> {
  await requireUser();
  try {
    const summary = await runUpdateCheck({ pluginIds: [id], force: true });
    refreshAll();
    if (summary.skipped) return { error: "Ein Check läuft bereits." };
    if (summary.failed.length) return { error: "Fehlgeschlagen, Details stehen beim Plugin." };
    return { ok: summary.updated.length ? "Aktualisiert." : "Schon aktuell." };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}

export async function savePluginServers(id: number, form: FormData) {
  await requireUser();
  await store.setPluginServers(id, ids(form, "servers"));
  refreshAll();
}

export async function toggleAutoUpdate(id: number, enabled: boolean) {
  await requireUser();
  await store.setAutoUpdate(id, enabled);
  refreshAll();
}

export async function removePlugin(id: number) {
  await requireUser();
  await store.deletePlugin(id);
  refreshAll();
}

export async function checkUpdates(_previous: UpdateState): Promise<UpdateState> {
  await requireUser();
  try {
    const summary = await runUpdateCheck();
    refreshAll();
    return { summary };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}
