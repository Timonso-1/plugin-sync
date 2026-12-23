import {
  addBackup,
  deleteBackup,
  getBackup,
  getServer,
  listBackups,
  logDeployment,
  markRolledBack,
  type BackupRow,
  type ServerRow,
} from "./db";
import { joinPath, listJars, readInstalled, type InstalledJar } from "./inventory";
import type { PluginMeta } from "./jar";
import { withLock } from "./lock";
import { deleteFiles, listFiles, moveFiles, power, serverState, uploadFile } from "./pelican";
import { errorMessage } from "./util";

export interface JarPackage {
  meta: PluginMeta;
  fileName: string;
  data: Buffer;
}

export type OutcomeStatus = "success" | "skipped" | "error";

export interface PluginOutcome {
  plugin: string;
  status: OutcomeStatus;
  message?: string;
}

export interface ServerResult {
  serverId: number;
  server: string;
  outcomes: PluginOutcome[];
  restarted: boolean;
  error?: string;
  /** Hinweis ohne Fehler, z. B. dass der Server offline ist und deshalb nicht neu gestartet wurde. */
  notice?: string;
}

export interface DeployOptions {
  restart: boolean;
  trigger: "manual" | "auto";
}

/** Liegt außerhalb des Plugin-Ordners, damit Paper und Velocity die Dateien nicht laden. */
export const BACKUP_DIR = ".pluginsync-backups";

function backupLimit(): number {
  const value = Number(process.env.BACKUPS_PER_PLUGIN ?? 3);
  return Number.isInteger(value) && value >= 1 ? value : 3;
}

const relative = (path: string) => path.replace(/^\/+/, "");
const pluginPath = (server: ServerRow, name: string) => relative(joinPath(server.plugin_dir, name));
const backupPath = (name: string) => `${BACKUP_DIR}/${name}`;
const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

let backupCounter = 0;
/** Eindeutig und kurz genug für die üblichen 255 Zeichen eines Dateinamens. */
function backupNameFor(fileName: string): string {
  backupCounter = (backupCounter + 1) % 1000;
  return `${Date.now()}-${String(backupCounter).padStart(3, "0")}-${fileName.slice(-200)}`;
}

export function deployToServers(servers: ServerRow[], jars: JarPackage[], options: DeployOptions): Promise<ServerResult[]> {
  return Promise.all(
    servers.map((server) => withLock(`server:${server.pelican_id}`, () => deployToServer(server, jars, options))),
  );
}

async function deployToServer(server: ServerRow, jars: JarPackage[], options: DeployOptions): Promise<ServerResult> {
  const result: ServerResult = { serverId: server.id, server: server.name, outcomes: [], restarted: false };

  const record = async (jar: JarPackage, status: OutcomeStatus, extra: { removed?: string[]; message?: string } = {}) => {
    result.outcomes.push({ plugin: jar.meta.name, status, message: extra.message });
    await logDeployment({
      server_id: server.id,
      server_name: server.name,
      plugin_name: jar.meta.name,
      version: jar.meta.version,
      file_name: jar.fileName,
      removed: extra.removed?.length ? extra.removed.join(", ") : null,
      status,
      message: extra.message ?? null,
      trigger: options.trigger,
    }).catch((error) => console.error("[deploy] Verlauf konnte nicht gespeichert werden:", error));
  };

  let installed: InstalledJar[];
  try {
    installed = await readInstalled(server);
  } catch (error) {
    result.error = errorMessage(error);
    for (const jar of jars) await record(jar, "error", { message: `Plugin-Ordner nicht lesbar: ${result.error}` });
    return result;
  }

  for (const jar of jars) {
    const matches = installed.filter((entry) => entry.meta && sameName(entry.meta.name, jar.meta.name));

    const identical =
      matches.length === 1 &&
      matches[0].meta?.version === jar.meta.version &&
      matches[0].file.size === jar.data.length;
    if (identical) {
      await record(jar, "skipped", { message: "Gleiche Version bereits installiert" });
      continue;
    }

    const occupied = installed.find((entry) => !matches.includes(entry) && entry.file.name === jar.fileName);
    if (occupied) {
      const owner = occupied.meta?.name ?? "einer unbekannten JAR";
      await record(jar, "error", { message: `Dateiname ${jar.fileName} ist bereits von ${owner} belegt` });
      continue;
    }

    try {
      await replaceJar(server, matches, {
        fileName: jar.fileName,
        size: jar.data.length,
        place: () => uploadFile(server.pelican_id, server.plugin_dir, jar.fileName, jar.data),
        discard: () => deleteFiles(server.pelican_id, server.plugin_dir, [jar.fileName]),
      });
      await record(jar, "success", { removed: matches.map((entry) => entry.file.name) });
      // Eine weitere JAR im selben Lauf darf diesen Dateinamen nicht überschreiben
      installed = installed.filter((entry) => !matches.includes(entry));
      installed.push({
        file: { name: jar.fileName, size: jar.data.length, is_file: true, modified_at: "" },
        meta: jar.meta,
      });
    } catch (error) {
      await record(jar, "error", { message: errorMessage(error) });
    }
  }

  if (options.restart && result.outcomes.some((outcome) => outcome.status === "success")) await restart(server, result);
  return result;
}

/** Startet nur laufende Server neu. Ein bewusst ausgeschalteter Server soll durch ein Update nicht angehen. */
async function restart(server: ServerRow, result: ServerResult): Promise<void> {
  try {
    const state = await serverState(server.pelican_id);
    if (state !== "running" && state !== "starting") {
      result.notice = "Server ist offline, das Update greift beim nächsten Start.";
      return;
    }
    await power(server.pelican_id, "restart");
    result.restarted = true;
  } catch (error) {
    result.error = `Neustart fehlgeschlagen: ${errorMessage(error)}`;
  }
}

interface Replacement {
  fileName: string;
  /** Erwartete Größe, falls bekannt. */
  size?: number;
  /** Legt die neue Datei im Plugin-Ordner ab. */
  place(): Promise<void>;
  /** Entfernt sie dort wieder, wenn der Tausch scheitert. */
  discard(): Promise<void>;
}

interface MovedJar {
  entry: InstalledJar;
  backupName: string;
}

/**
 * Tauscht JARs so aus, dass bei einem Fehler die alte Version wieder an ihrem Platz liegt:
 * alte Dateien ins Backup verschieben, neue Datei ablegen, Ergebnis prüfen.
 */
async function replaceJar(server: ServerRow, old: InstalledJar[], next: Replacement): Promise<void> {
  const moved: MovedJar[] = old.map((entry) => ({ entry, backupName: backupNameFor(entry.file.name) }));

  try {
    if (moved.length) {
      await moveFiles(
        server.pelican_id,
        moved.map(({ entry, backupName }) => ({ from: pluginPath(server, entry.file.name), to: backupPath(backupName) })),
      );
      const saved = await listBackupFiles(server);
      const unsaved = moved.filter(({ backupName }) => !saved.has(backupName));
      if (unsaved.length) {
        throw new Error(`${unsaved.map(({ entry }) => entry.file.name).join(", ")} konnte nicht gesichert werden`);
      }
    }
    await next.place();
    const placed = (await listJars(server)).find((file) => file.name === next.fileName);
    if (!placed) throw new Error(`${next.fileName} fehlt nach dem Ablegen auf dem Server`);
    if (next.size !== undefined && placed.size !== next.size) {
      throw new Error(`${next.fileName} ist unvollständig (${placed.size} statt ${next.size} Bytes)`);
    }
  } catch (error) {
    const problem = await undo(server, moved, next);
    throw new Error(problem ? `${errorMessage(error)}. ${problem}` : errorMessage(error));
  }

  // Ab hier ist der Tausch erfolgreich. Probleme beim Verwalten der Backups dürfen ihn nicht mehr als Fehler melden.
  try {
    for (const { entry, backupName } of moved) {
      await addBackup({
        server_id: server.id,
        plugin_name: entry.meta?.name ?? entry.file.name,
        version: entry.meta?.version ?? null,
        file_name: entry.file.name,
        backup_name: backupName,
      });
    }
    for (const name of new Set(moved.map(({ entry }) => entry.meta?.name ?? entry.file.name))) {
      await pruneBackups(server, name);
    }
  } catch (error) {
    console.error(`[deploy] Backup auf ${server.name} konnte nicht verwaltet werden:`, error);
  }
}

/** Stellt den Zustand vor dem Tausch her. Gibt eine Meldung zurück, falls das nicht vollständig gelang. */
async function undo(server: ServerRow, moved: MovedJar[], next: Replacement): Promise<string | null> {
  const names = async () => new Set((await listJars(server)).map((file) => file.name));
  try {
    const saved = moved.length ? await listBackupFiles(server) : new Set<string>();
    const toRestore = moved.filter(({ backupName }) => saved.has(backupName));

    // Trägt eine nie verschobene alte Datei denselben Namen, ist sie das Original und muss bleiben
    const isOriginal = moved.some((item) => item.entry.file.name === next.fileName && !toRestore.includes(item));
    if (!isOriginal) {
      // Scheitert das Entfernen, soll die alte Version trotzdem zurückkommen. Die Endkontrolle unten meldet Reste.
      await names()
        .then((present) => (present.has(next.fileName) ? next.discard() : undefined))
        .catch((error) => console.error(`[deploy] ${next.fileName} auf ${server.name} nicht entfernt:`, error));
    }

    if (toRestore.length) {
      await moveFiles(
        server.pelican_id,
        toRestore.map(({ entry, backupName }) => ({ from: backupPath(backupName), to: pluginPath(server, entry.file.name) })),
      );
    }
    const present = await names();
    const lost = moved.filter(({ entry }) => !present.has(entry.file.name));
    const isLeftover = present.has(next.fileName) && !moved.some(({ entry }) => entry.file.name === next.fileName);
    if (!lost.length) return isLeftover ? `${next.fileName} liegt noch unvollständig im Plugin-Ordner` : null;
    return `Alte Version nicht wiederhergestellt, sie liegt unter ${lost.map(({ backupName }) => backupPath(backupName)).join(", ")}`;
  } catch (error) {
    if (!moved.length) return `Aufräumen fehlgeschlagen (${errorMessage(error)})`;
    const paths = moved.map(({ backupName }) => backupPath(backupName)).join(", ");
    return `Wiederherstellen der alten Version fehlgeschlagen (${errorMessage(error)}), mögliche Ablage: ${paths}`;
  }
}

/** Fragt zuerst das Wurzelverzeichnis ab, weil der Ordner vor dem ersten Backup nicht existiert. */
async function listBackupFiles(server: ServerRow): Promise<Set<string>> {
  const root = await listFiles(server.pelican_id, "/");
  if (!root.some((file) => !file.is_file && file.name === BACKUP_DIR)) return new Set();
  return new Set((await listFiles(server.pelican_id, `/${BACKUP_DIR}`)).map((file) => file.name));
}

async function pruneBackups(server: ServerRow, pluginName: string): Promise<void> {
  const outdated = (await listBackups(server.id, pluginName)).slice(backupLimit());
  for (const backup of outdated) {
    await deleteFiles(server.pelican_id, `/${BACKUP_DIR}`, [backup.backup_name]);
    await deleteBackup(backup.id);
  }
}

/** Spielt eine gesicherte Version zurück. Die aktuelle Version wandert dabei selbst ins Backup. */
export async function rollback(backupId: number, restartAfter: boolean): Promise<ServerResult> {
  const backup = await getBackup(backupId);
  const server = backup && (await getServer(backup.server_id));
  if (!backup || !server) throw new Error("Dieses Backup gibt es nicht mehr");
  return withLock(`server:${server.pelican_id}`, () => rollbackOnServer(server, backup, restartAfter));
}

async function rollbackOnServer(server: ServerRow, backup: BackupRow, restartAfter: boolean): Promise<ServerResult> {
  const result: ServerResult = { serverId: server.id, server: server.name, outcomes: [], restarted: false };
  // Innerhalb der Sperre erneut prüfen, ein paralleler Lauf könnte das Backup schon verbraucht haben
  if (!(await getBackup(backup.id))) throw new Error("Dieses Backup gibt es nicht mehr");

  let removed: string[] = [];
  let status: OutcomeStatus = "success";
  let message = "Rollback";
  try {
    if (!(await listBackupFiles(server)).has(backup.backup_name)) {
      throw new Error(`Backup-Datei ${backupPath(backup.backup_name)} fehlt auf dem Server`);
    }
    const installed = await readInstalled(server);
    const current = installed.filter((entry) => entry.meta && sameName(entry.meta.name, backup.plugin_name));
    if (installed.some((entry) => !current.includes(entry) && entry.file.name === backup.file_name)) {
      throw new Error(`Dateiname ${backup.file_name} ist bereits von einem anderen Plugin belegt`);
    }
    removed = current.map((entry) => entry.file.name);

    // Eintrag zuerst entfernen, damit das Aufräumen alter Backups diese Datei nicht löscht
    await deleteBackup(backup.id);
    try {
      const stored = backupPath(backup.backup_name);
      const target = pluginPath(server, backup.file_name);
      await replaceJar(server, current, {
        fileName: backup.file_name,
        place: () => moveFiles(server.pelican_id, [{ from: stored, to: target }]),
        discard: () => moveFiles(server.pelican_id, [{ from: target, to: stored }]),
      });
    } catch (error) {
      await addBackup(backup);
      throw error;
    }
    await markRolledBack(server.id, backup.plugin_name, backup.version);
  } catch (error) {
    status = "error";
    message = `Rollback fehlgeschlagen: ${errorMessage(error)}`;
  }

  result.outcomes.push({ plugin: backup.plugin_name, status, message });
  await logDeployment({
    server_id: server.id,
    server_name: server.name,
    plugin_name: backup.plugin_name,
    version: backup.version,
    file_name: backup.file_name,
    removed: status === "success" && removed.length ? removed.join(", ") : null,
    status,
    message,
    trigger: "manual",
  }).catch((error) => console.error("[deploy] Verlauf konnte nicht gespeichert werden:", error));

  if (status === "success" && restartAfter) await restart(server, result);
  return result;
}
