import { createHash } from "node:crypto";
import { parseAllDocuments } from "yaml";
import { addConfigBackup, deleteConfigBackup, listConfigBackups, type ServerRow } from "./db";
import { serverLock, withLock } from "./lock";
import { downloadFile, listFiles, writeFile } from "./pelican";
import { BACKUP_DIR, backupNameFor, backupPath, deleteBackupFiles, joinPath, listBackupFiles } from "./swap";
import { errorMessage, formatBytes } from "./util";

export const MAX_CONFIG_BYTES = 1024 * 1024;
/** Gesicherte Fassungen pro Datei. */
const KEEP_BACKUPS = 10;
const EXTENSIONS = new Set(["yml", "yaml", "json", "json5", "jsonc", "toml", "conf", "hocon", "properties", "ini", "cfg", "txt", "lang", "md", "csv", "xml"]);

export interface ConfigEntry {
  name: string;
  /** Pfad ab dem Plugin-Ordner. */
  path: string;
  isFolder: boolean;
  size: number;
}

export interface ConfigFile {
  /** Zeilenenden immer als \n, beim Speichern kommen die ursprünglichen zurück. */
  content: string;
  /** Prüfsumme der Datei auf dem Server, erkennt Änderungen von außen. */
  hash: string;
}

export class ConfigError extends Error {}
/** Die Datei wurde geändert, seit sie geöffnet wurde. */
export class ConfigConflict extends ConfigError {}

const hashOf = (data: Buffer) => createHash("sha256").update(data).digest("hex");

/** Prüft einen Pfad aus dem Browser. Er darf den Plugin-Ordner nicht verlassen. "" ist der Ordner selbst. */
export function safePath(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 400) return null;
  if (value === "") return "";
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return null;
  const parts = value.split("/");
  return parts.some((part) => part === "" || part === "." || part === ".." || part === BACKUP_DIR) ? null : value;
}

export function isConfigFile(path: string): boolean {
  const name = path.split("/").at(-1)!;
  return name.includes(".") && EXTENSIONS.has(name.split(".").at(-1)!.toLowerCase());
}

const parentOf = (path: string) => path.split("/").slice(0, -1).join("/");
const absolute = (server: ServerRow, path: string) => (path ? joinPath(server.plugin_dir, path) : server.plugin_dir);

/** Unterordner und bearbeitbare Dateien eines Ordners, Ordner zuerst. */
export async function listConfigs(server: ServerRow, folder: string): Promise<ConfigEntry[]> {
  const entries = await listFiles(server.pelican_id, absolute(server, folder));
  return entries
    .filter((entry) => !entry.name.startsWith(".") && (!entry.is_file || isConfigFile(entry.name)))
    .map((entry) => ({ name: entry.name, path: folder ? `${folder}/${entry.name}` : entry.name, isFolder: !entry.is_file, size: entry.size }))
    .sort((a, b) => Number(b.isFolder) - Number(a.isFolder) || a.name.localeCompare(b.name, "de"));
}

async function readRaw(server: ServerRow, path: string): Promise<Buffer> {
  if (!isConfigFile(path)) throw new ConfigError("Diese Art von Datei lässt sich hier nicht öffnen.");
  const name = path.split("/").at(-1);
  const entry = (await listFiles(server.pelican_id, absolute(server, parentOf(path)))).find((file) => file.is_file && file.name === name);
  if (!entry) throw new ConfigError("Diese Datei gibt es nicht mehr.");
  if (entry.size > MAX_CONFIG_BYTES) throw new ConfigError(`Die Datei ist zu groß, erlaubt sind ${formatBytes(MAX_CONFIG_BYTES)}.`);
  return downloadFile(server.pelican_id, absolute(server, path));
}

function decode(data: Buffer): string {
  let text: string;
  try {
    // Ohne ignoreBOM ginge eine Markierung am Dateianfang beim Speichern verloren
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data);
  } catch {
    throw new ConfigError("Die Datei ist nicht als UTF-8 gespeichert. Beim Speichern gingen Zeichen kaputt, deshalb bleibt sie zu.");
  }
  if (text.includes("\0")) throw new ConfigError("Das ist keine Textdatei.");
  return text;
}

/** Windows-Zeilenenden, aber nur wenn wirklich jede Zeile so endet. */
const usesCrlf = (text: string) => text.includes("\r\n") && !/(?<!\r)\n/.test(text);
const toEditor = (text: string) => text.replaceAll("\r\n", "\n");

export async function readConfig(server: ServerRow, path: string): Promise<ConfigFile> {
  const data = await readRaw(server, path);
  return { content: toEditor(decode(data)), hash: hashOf(data) };
}

/** Meldet Schreibfehler in YAML und JSON, bevor ein Plugin daran scheitert. null heißt: nichts gefunden. */
export function findSyntaxError(path: string, content: string): string | null {
  const extension = path.split(".").at(-1)!.toLowerCase();
  if (extension === "yml" || extension === "yaml") {
    const documents = parseAllDocuments(content);
    const error = Array.isArray(documents) ? documents.flatMap((document) => document.errors)[0] : undefined;
    // Danach folgt ein Ausschnitt der Datei, die erste Zeile nennt schon Grund und Stelle
    return error ? error.message.split("\n")[0].replace(/:$/, "") : null;
  }
  if (extension !== "json") return null;
  try {
    JSON.parse(content);
    return null;
  } catch (error) {
    return errorMessage(error);
  }
}

/** Sichert die alte Fassung und schreibt die neue. Der Aufrufer prüft das Recht. */
export function saveConfig(server: ServerRow, path: string, content: string, expectedHash: string, actor: string): Promise<ConfigFile> {
  return withLock(serverLock(server.pelican_id), async () => {
    const before = await readRaw(server, path);
    if (hashOf(before) !== expectedHash) {
      throw new ConfigConflict("Die Datei wurde inzwischen auf dem Server geändert. Lade sie neu und übertrage deine Änderungen.");
    }
    const old = decode(before);
    const plain = toEditor(content);
    const next = usesCrlf(old) ? plain.replaceAll("\n", "\r\n") : plain;
    const data = Buffer.from(next, "utf8");
    if (data.length > MAX_CONFIG_BYTES) throw new ConfigError(`Die Datei wird zu groß, erlaubt sind ${formatBytes(MAX_CONFIG_BYTES)}.`);
    if (data.equals(before)) return { content: plain, hash: expectedHash };

    const backupName = backupNameFor(path.split("/").at(-1)!);
    await writeFile(server.pelican_id, `/${backupPath(backupName)}`, old);
    if (!(await downloadFile(server.pelican_id, `/${backupPath(backupName)}`)).equals(before)) {
      throw new ConfigError("Die alte Fassung ließ sich nicht sichern, deshalb wurde nichts geändert.");
    }
    await addConfigBackup({ server_id: server.id, path, backup_name: backupName, actor_name: actor });

    const target = absolute(server, path);
    try {
      await writeFile(server.pelican_id, target, next);
      if (!(await downloadFile(server.pelican_id, target)).equals(data)) throw new Error("Die Datei kam unvollständig an");
    } catch (error) {
      // Wings leert die Datei vor dem Schreiben, ein Abbruch ließe also eine kaputte Config zurück
      const restored = await writeFile(server.pelican_id, target, old).then(() => true, () => false);
      throw new ConfigError(
        restored
          ? `Speichern fehlgeschlagen, die alte Fassung ist wieder da: ${errorMessage(error)}`
          : `Speichern fehlgeschlagen. Die alte Fassung liegt auf dem Server unter ${backupPath(backupName)}: ${errorMessage(error)}`,
      );
    }
    await prune(server, path).catch((error) => console.error(`[configs] Aufräumen auf ${server.name}:`, error));
    return { content: plain, hash: hashOf(data) };
  });
}

async function prune(server: ServerRow, path: string): Promise<void> {
  for (const backup of (await listConfigBackups(server.id, path)).slice(KEEP_BACKUPS)) {
    await deleteBackupFiles(server, [backup.backup_name]);
    await deleteConfigBackup(backup.id);
  }
}

/** Inhalt einer gesicherten Fassung, zum Ansehen und Übernehmen. */
export async function readConfigBackup(server: ServerRow, backupName: string): Promise<string> {
  if (!(await listBackupFiles(server)).has(backupName)) throw new ConfigError("Diese Sicherung liegt nicht mehr auf dem Server.");
  return toEditor(decode(await downloadFile(server.pelican_id, `/${backupPath(backupName)}`)));
}
