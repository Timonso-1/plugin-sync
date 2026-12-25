import { createHash } from "node:crypto";
import {
  addBackup,
  clearRestartFlag,
  deleteBackup,
  deleteStartCheck,
  getBackup,
  getServer,
  listBackups,
  listStartChecks,
  logDeployment,
  markRolledBack,
  saveStartCheck,
  unassignByName,
  type BackupRow,
  type DeploymentRow,
  type ServerRow,
} from "./db";
import { readInstalled, type InstalledJar } from "./inventory";
import type { PluginMeta } from "./jar";
import { enqueue, findQueuedJob } from "./jobs";
import { serverLock, withLock } from "./lock";
import { deleteFiles, power, serverStatus, uploadFile } from "./pelican";
import { backupPath, deleteBackupFiles, fromBackup, listBackupFiles, swapFiles, type Swap } from "./swap";
import { startTimeoutMs } from "./timing";
import { errorMessage, parseDbDate } from "./util";

export { BACKUP_DIR } from "./swap";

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
  /** Aufgabe des Workers, die jetzt prüft, ob der Server sauber startet. */
  checkJob?: number;
  error?: string;
  /** Hinweis ohne Fehler, z. B. dass der Server offline ist und deshalb nicht neu gestartet wurde. */
  notice?: string;
}

export interface DeployOptions {
  restart: boolean;
  trigger: DeploymentRow["trigger"];
  /** false schaltet Startprüfung und automatischen Rollback ab, z. B. auf PR-Testservern. */
  startCheck?: boolean;
}

function backupLimit(): number {
  const value = Number(process.env.BACKUPS_PER_PLUGIN ?? 3);
  return Number.isInteger(value) && value >= 1 ? value : 3;
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** JARs ohne lesbare Beschreibung laufen unter ihrem Dateinamen. */
export const jarLabel = (entry: InstalledJar) => entry.meta?.name ?? entry.file.name;

type LogEntry = Pick<DeploymentRow, "plugin_name" | "version" | "file_name" | "status" | "message" | "trigger" | "action"> & {
  removed: string[];
};

async function writeLog(server: ServerRow, entry: LogEntry): Promise<void> {
  await logDeployment({
    ...entry,
    server_id: server.id,
    server_name: server.name,
    removed: entry.removed.length ? entry.removed.join(", ") : null,
  }).catch((error) => console.error("[deploy] Verlauf konnte nicht gespeichert werden:", error));
}

/** Während ein Neustart geprüft wird, würde ein zweiter Austausch das Ergebnis verfälschen. */
export async function isStartCheckRunning(serverId: number): Promise<boolean> {
  const limit = Date.now() - startTimeoutMs() - 5 * 60_000;
  return (await listStartChecks(serverId)).some((row) => row.restarted && parseDbDate(row.created_at).getTime() > limit);
}

const BUSY = "Die Startprüfung nach dem letzten Austausch läuft noch, bitte gleich erneut versuchen";

export function deployToServers(servers: ServerRow[], jars: JarPackage[], options: DeployOptions): Promise<ServerResult[]> {
  return Promise.all(
    servers.map(async (server) => {
      try {
        return await withLock(serverLock(server.pelican_id), () => deployToServer(server, jars, options));
      } catch (error) {
        return failAll(server, jars, options, errorMessage(error));
      }
    }),
  );
}

async function failAll(server: ServerRow, jars: JarPackage[], options: DeployOptions, error: string): Promise<ServerResult> {
  for (const jar of jars) {
    await writeLog(server, {
      plugin_name: jar.meta.name,
      version: jar.meta.version,
      file_name: jar.fileName,
      removed: [],
      status: "error",
      message: error,
      trigger: options.trigger,
      action: "deploy",
    });
  }
  const outcomes = jars.map((jar) => ({ plugin: jar.meta.name, status: "error" as const, message: error }));
  return { serverId: server.id, server: server.name, outcomes, restarted: false, error };
}

interface Replaced {
  jar: JarPackage;
  hadOld: boolean;
  backupId: number | null;
}

async function deployToServer(server: ServerRow, jars: JarPackage[], options: DeployOptions): Promise<ServerResult> {
  if (await isStartCheckRunning(server.id)) return failAll(server, jars, options, BUSY);

  let installed: InstalledJar[];
  try {
    installed = await readInstalled(server);
  } catch (error) {
    return failAll(server, jars, options, `Plugin-Ordner nicht lesbar: ${errorMessage(error)}`);
  }

  const result: ServerResult = { serverId: server.id, server: server.name, outcomes: [], restarted: false };
  const done: Replaced[] = [];
  const record = async (jar: JarPackage, status: OutcomeStatus, removed: string[] = [], message?: string) => {
    result.outcomes.push({ plugin: jar.meta.name, status, message });
    await writeLog(server, {
      plugin_name: jar.meta.name,
      version: jar.meta.version,
      file_name: jar.fileName,
      removed,
      status,
      message: message ?? null,
      trigger: options.trigger,
      action: "deploy",
    });
  };

  for (const jar of jars) {
    const matches = installed.filter((entry) => entry.meta && sameName(entry.meta.name, jar.meta.name));

    const sha512 = createHash("sha512").update(jar.data).digest("hex");
    // Gleiche Version und Größe reichen nicht, ein neu gebautes SNAPSHOT kann beides behalten
    const identical = matches.length === 1 && matches[0].meta?.version === jar.meta.version && matches[0].sha512 === sha512;
    if (identical) {
      await record(jar, "skipped", [], "Gleiche Version bereits installiert");
      continue;
    }

    const occupied = installed.find((entry) => !matches.includes(entry) && entry.file.name === jar.fileName);
    if (occupied) {
      const owner = occupied.meta?.name ?? "einer unbekannten JAR";
      await record(jar, "error", [], `Dateiname ${jar.fileName} ist bereits von ${owner} belegt`);
      continue;
    }

    try {
      const backupIds = await replaceJar(server, matches, {
        fileName: jar.fileName,
        size: jar.data.length,
        place: () => uploadFile(server.pelican_id, server.plugin_dir, jar.fileName, jar.data),
        discard: () => deleteFiles(server.pelican_id, server.plugin_dir, [jar.fileName]),
      });
      done.push({ jar, hadOld: matches.length > 0, backupId: backupIds[0] ?? null });
      await record(
        jar,
        "success",
        matches.map((entry) => entry.file.name),
      );
      // Eine weitere JAR im selben Lauf darf diesen Dateinamen nicht überschreiben
      installed = installed.filter((entry) => !matches.includes(entry));
      installed.push({
        file: { name: jar.fileName, size: jar.data.length, is_file: true, modified_at: "" },
        meta: jar.meta,
        sha512,
      });
    } catch (error) {
      await record(jar, "error", [], errorMessage(error));
    }
  }

  if (done.length) await activate(server, done, options, result);
  return result;
}

/** Startet bei Bedarf neu und merkt die ausgetauschten Plugins für die Startprüfung vor. */
async function activate(server: ServerRow, done: Replaced[], options: DeployOptions, result: ServerResult): Promise<void> {
  const check = Boolean(server.start_check) && options.startCheck !== false;
  let state: string | null = null;
  try {
    state = (await serverStatus(server.pelican_id)).state;
  } catch (error) {
    if (options.restart) result.error = `Neustart fehlgeschlagen: ${errorMessage(error)}`;
  }
  // Ein bewusst ausgeschalteter Server soll durch ein Update nicht angehen
  const isOn = state === "running" || state === "starting";
  const willRestart = options.restart && isOn;
  if (options.restart && state !== null && !isOn) {
    result.notice = "Server ist offline, das Update greift beim nächsten Start.";
  }

  if (check) {
    // Vor dem Neustart speichern, damit der Zeitpunkt sicher davor liegt
    for (const { jar, hadOld, backupId } of done) {
      await saveStartCheck({
        server_id: server.id,
        plugin_name: jar.meta.name,
        version: jar.meta.version,
        file_name: jar.fileName,
        replaced: hadOld ? 1 : 0,
        backup_id: backupId,
        restarted: willRestart ? 1 : 0,
        was_running: state === "running" ? 1 : 0,
      });
    }
  }
  if (!willRestart) return;

  try {
    await power(server.pelican_id, "restart");
    result.restarted = true;
  } catch (error) {
    result.error = `Neustart fehlgeschlagen: ${errorMessage(error)}`;
    await clearRestartFlag(server.id);
    return;
  }
  if (check) {
    result.checkJob = (await enqueueStartCheck(server)) ?? undefined;
  }
}

export async function enqueueStartCheck(server: Pick<ServerRow, "id" | "name">): Promise<number | null> {
  const dedupeKey = `start-check:${server.id}`;
  const created = await enqueue({
    type: "start-check",
    title: `Startprüfung ${server.name}`,
    payload: { serverId: server.id },
    lockKey: `start-check:${server.id}`,
    dedupeKey,
    maxAttempts: 3,
    // Start abwarten, bei einem Rollback ein zweites Mal
    timeoutMs: 2 * startTimeoutMs() + 5 * 60_000,
  });
  return created ?? findQueuedJob(dedupeKey);
}

/** Tauscht die JARs eines Plugins und verwaltet deren Backups. Gibt die IDs der neuen Backups zurück. */
async function replaceJar(server: ServerRow, old: InstalledJar[], add?: Swap["add"]): Promise<number[]> {
  const moved = await swapFiles(server, {
    directory: server.plugin_dir,
    remove: old.map((entry) => entry.file.name),
    add,
  });

  // Ab hier ist der Tausch erfolgreich. Probleme beim Verwalten der Backups dürfen ihn nicht mehr als Fehler melden.
  const ids: number[] = [];
  try {
    for (const [index, { fileName, backupName }] of moved.entries()) {
      const entry = old[index];
      ids.push(
        await addBackup({
          server_id: server.id,
          plugin_name: jarLabel(entry),
          version: entry.meta?.version ?? null,
          file_name: fileName,
          backup_name: backupName,
        }),
      );
    }
    for (const name of new Set(old.map(jarLabel))) await pruneBackups(server, name);
  } catch (error) {
    console.error(`[deploy] Backup auf ${server.name} konnte nicht verwaltet werden:`, error);
  }
  return ids;
}

async function pruneBackups(server: ServerRow, pluginName: string): Promise<void> {
  for (const backup of (await listBackups(server.id, pluginName)).slice(backupLimit())) {
    await deleteBackupFiles(server, [backup.backup_name]);
    await deleteBackup(backup.id);
  }
}

/** Startet einen laufenden Server neu, ohne Startprüfung. */
async function restartIfOn(server: ServerRow, result: ServerResult): Promise<void> {
  try {
    const { state } = await serverStatus(server.pelican_id);
    if (state !== "running" && state !== "starting") {
      result.notice = "Server ist offline, die Änderung greift beim nächsten Start.";
      return;
    }
    await power(server.pelican_id, "restart");
    result.restarted = true;
  } catch (error) {
    result.error = `Neustart fehlgeschlagen: ${errorMessage(error)}`;
  }
}

/** Spielt eine gesicherte Version zurück. Die aktuelle Version wandert dabei selbst ins Backup. */
export async function rollback(backupId: number, restartAfter: boolean): Promise<ServerResult> {
  const backup = await getBackup(backupId);
  const server = backup && (await getServer(backup.server_id));
  if (!backup || !server) throw new Error("Dieses Backup gibt es nicht mehr");
  return withLock(serverLock(server.pelican_id), async () => {
    if (await isStartCheckRunning(server.id)) throw new Error(BUSY);
    const result = await restoreBackup(server, backup, "manual", "Von Hand zurückgesetzt");
    if (result.outcomes[0].status === "success" && restartAfter) await restartIfOn(server, result);
    return result;
  });
}

async function restoreBackup(
  server: ServerRow,
  backup: BackupRow,
  trigger: DeploymentRow["trigger"],
  reason: string,
): Promise<ServerResult> {
  // Innerhalb der Sperre erneut prüfen, ein paralleler Lauf könnte das Backup schon verbraucht haben
  if (!(await getBackup(backup.id))) throw new Error("Dieses Backup gibt es nicht mehr");

  let removed: string[] = [];
  let status: OutcomeStatus = "success";
  let message = reason;
  try {
    if (!(await listBackupFiles(server)).has(backup.backup_name)) {
      throw new Error(`Backup-Datei ${backupPath(backup.backup_name)} fehlt auf dem Server`);
    }
    const installed = await readInstalled(server);
    const current = installed.filter((entry) => sameName(jarLabel(entry), backup.plugin_name));
    if (installed.some((entry) => !current.includes(entry) && entry.file.name === backup.file_name)) {
      throw new Error(`Dateiname ${backup.file_name} ist bereits von einem anderen Plugin belegt`);
    }
    removed = current.map((entry) => entry.file.name);

    // Eintrag zuerst entfernen, damit das Aufräumen alter Backups diese Datei nicht löscht
    await deleteBackup(backup.id);
    try {
      await replaceJar(server, current, fromBackup(server, server.plugin_dir, backup.backup_name, backup.file_name));
    } catch (error) {
      await addBackup(backup);
      throw error;
    }
    await deleteStartCheck(server.id, backup.plugin_name);
    await markRolledBack(server.id, backup.plugin_name, backup.version);
  } catch (error) {
    status = "error";
    message = `Zurücksetzen fehlgeschlagen: ${errorMessage(error)}`;
  }

  await writeLog(server, {
    plugin_name: backup.plugin_name,
    version: backup.version,
    file_name: backup.file_name,
    removed: status === "success" ? removed : [],
    status,
    message,
    trigger,
    action: "rollback",
  });
  return {
    serverId: server.id,
    server: server.name,
    outcomes: [{ plugin: backup.plugin_name, status, message }],
    restarted: false,
  };
}

async function removeJars(
  server: ServerRow,
  pluginName: string,
  trigger: DeploymentRow["trigger"],
  reason: string | null,
): Promise<PluginOutcome> {
  let status: OutcomeStatus = "success";
  let message = reason;
  let targets: InstalledJar[] = [];
  try {
    targets = (await readInstalled(server)).filter((entry) => sameName(jarLabel(entry), pluginName));
    if (!targets.length) return { plugin: pluginName, status: "skipped", message: "War dort nicht installiert" };
    await replaceJar(server, targets);
    await deleteStartCheck(server.id, pluginName);
  } catch (error) {
    status = "error";
    message = errorMessage(error);
  }
  await writeLog(server, {
    plugin_name: pluginName,
    version: targets[0]?.meta?.version ?? null,
    file_name: null,
    removed: status === "success" ? targets.map((entry) => entry.file.name) : [],
    status,
    message,
    trigger,
    action: "remove",
  });
  return { plugin: pluginName, status, message: message ?? undefined };
}

/** Entfernt ein Plugin von Servern. Die JAR bleibt als Backup und lässt sich zurückspielen. */
export function removeFromServers(servers: ServerRow[], pluginName: string): Promise<ServerResult[]> {
  return Promise.all(
    servers.map(async (server): Promise<ServerResult> => {
      const result: ServerResult = { serverId: server.id, server: server.name, outcomes: [], restarted: false };
      try {
        await withLock(serverLock(server.pelican_id), async () => {
          if (await isStartCheckRunning(server.id)) throw new Error(BUSY);
          const outcome = await removeJars(server, pluginName, "manual", null);
          result.outcomes.push(outcome);
          if (outcome.status !== "success") return;
          await unassignByName(server.id, pluginName);
          if (server.auto_restart) await restartIfOn(server, result);
        });
      } catch (error) {
        result.outcomes.push({ plugin: pluginName, status: "error", message: errorMessage(error) });
      }
      return result;
    }),
  );
}

/**
 * Nimmt einen Austausch zurück, dessen Start gescheitert ist. Gab es vorher keine Version, kommt das Plugin weg.
 * Der Aufrufer muss die Sperre des Servers halten.
 */
export async function revertDeploy(
  server: ServerRow,
  check: { plugin_name: string; replaced: number; backup_id: number | null },
  reason: string,
): Promise<PluginOutcome> {
  if (!check.replaced) {
    const outcome = await removeJars(server, check.plugin_name, "auto", reason);
    if (outcome.status === "success") await markRolledBack(server.id, check.plugin_name, null);
    return outcome;
  }
  const backup = check.backup_id === null ? null : await getBackup(check.backup_id);
  if (!backup) {
    return { plugin: check.plugin_name, status: "error", message: `${reason}. Kein Backup zum Zurücksetzen gefunden` };
  }
  return (await restoreBackup(server, backup, "auto", reason)).outcomes[0];
}
