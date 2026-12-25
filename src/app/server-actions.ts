"use server";

import { audit } from "@/lib/audit";
import { ConfigConflict, findSyntaxError, readConfig, readConfigBackup, safePath, saveConfig } from "@/lib/configs";
import * as store from "@/lib/db";
import { PelicanError, sendCommand } from "@/lib/pelican";
import type { ServerAction } from "@/lib/permissions";
import { authorizeOn, DENIED, type PanelUser } from "@/lib/session";
import { errorMessage } from "@/lib/util";

const GONE = { error: "Server nicht gefunden." };
const BAD_PATH = { error: "Ungültiger Pfad." };

async function open(action: ServerAction, id: number): Promise<{ error: string } | { user: PanelUser; server: store.ServerRow }> {
  const user = await authorizeOn(action, id);
  if (!user) return DENIED;
  const server = await store.getServer(id);
  return server?.kind === "managed" ? { user, server } : GONE;
}

// --- Konsole ---

const MAX_COMMAND = 500;

export async function sendConsoleCommand(id: number, input: string): Promise<{ error?: string }> {
  const target = await open("console", id);
  if ("error" in target) return target;
  // In der Konsole stehen Befehle ohne Schrägstrich
  const command = typeof input === "string" ? input.trim().replace(/^\//, "") : "";
  if (!command) return { error: "Kein Befehl eingegeben." };
  if (command.length > MAX_COMMAND) return { error: `Höchstens ${MAX_COMMAND} Zeichen.` };
  // Ein Zeilenumbruch wäre ein zweiter Befehl, der im Protokoll untergeht
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(command)) return { error: "Der Befehl darf nur eine Zeile haben." };
  await audit(target.user, "server.command", `${command} auf ${target.server.name}`);
  try {
    await sendCommand(target.server.pelican_id, command);
    return {};
  } catch (error) {
    if (error instanceof PelicanError && error.status === 502) return { error: "Der Server ist nicht gestartet." };
    return { error: errorMessage(error) };
  }
}

// --- Configs ---

export type SaveResult = { error: string; conflict?: boolean } | { invalid: string } | { content: string; hash: string };

/**
 * Speichert eine Config. Bei einem Schreibfehler darin nur mit force.
 * Der Inhalt kommt als Datei im Formular, als Text bricht React ab einer Million Zeichen ab.
 */
export async function saveConfigFile(id: number, file: string, form: FormData, hash: string, force: boolean): Promise<SaveResult> {
  const target = await open("configs", id);
  if ("error" in target) return target;
  const path = safePath(file);
  const upload = form instanceof FormData ? form.get("content") : null;
  if (!path || !(upload instanceof Blob) || typeof hash !== "string") return BAD_PATH;
  // Nicht upload.text(), das verschluckt eine Markierung (BOM) am Dateianfang
  const content = Buffer.from(await upload.arrayBuffer()).toString("utf8");
  const invalid = findSyntaxError(path, content);
  if (invalid && !force) return { invalid };
  await audit(target.user, "config.edit", `${path} auf ${target.server.name}`);
  try {
    return await saveConfig(target.server, path, content, hash, target.user.name);
  } catch (error) {
    return { error: errorMessage(error), conflict: error instanceof ConfigConflict };
  }
}

export async function loadConfigBackup(backupId: number): Promise<{ error: string } | { content: string }> {
  const backup = Number.isSafeInteger(backupId) ? await store.getConfigBackup(backupId) : null;
  // Ohne Recht dieselbe Antwort wie bei einer Sicherung, die es nicht gibt
  const target = await open("configs", backup?.server_id ?? 0);
  if ("error" in target || !backup) return DENIED;
  try {
    return { content: await readConfigBackup(target.server, backup.backup_name) };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}

export interface ConfigOnServer {
  id: number;
  name: string;
  content?: string;
  error?: string;
}

/** Dieselbe Datei auf allen anderen Servern, deren Configs dieser Account sehen darf. */
export async function compareConfig(id: number, file: string): Promise<{ error: string } | ConfigOnServer[]> {
  const target = await open("configs", id);
  if ("error" in target) return target;
  const path = safePath(file);
  if (!path) return BAD_PATH;
  const others = target.user.ability.filter("configs", await store.listServers()).filter((server) => server.id !== id);
  return Promise.all(
    others.map(async (server): Promise<ConfigOnServer> => {
      const base = { id: server.id, name: server.name };
      return readConfig(server, path).then(
        ({ content }) => ({ ...base, content }),
        // Fehlt schon der Ordner, meldet Pelican nur einen allgemeinen Fehler
        (error) => ({ ...base, error: error instanceof PelicanError ? "Dort nicht gefunden" : errorMessage(error) }),
      );
    }),
  );
}
