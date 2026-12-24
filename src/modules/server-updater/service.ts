import { createHash } from "node:crypto";
import { getServer, listServers, type ServerRow } from "../../lib/db";
import { isStartCheckRunning } from "../../lib/deploy";
import { enqueue } from "../../lib/jobs";
import { serverLock, withLock } from "../../lib/lock";
import { notifyInfo, notifyProblem } from "../../lib/notify";
import {
  createPanelBackup,
  deleteFiles,
  deletePanelBackup,
  downloadFile,
  getPanelBackup,
  listFiles,
  power,
  restorePanelBackup,
  serverDetails,
  serverStatus,
  uploadFile,
} from "../../lib/pelican";
import { findLoadErrors, readLatestLog } from "../../lib/server-log";
import { waitForStart, waitForStop } from "../../lib/start";
import { deleteBackupFiles, fromBackup, swapFiles } from "../../lib/swap";
import { sleep, startTimeoutMs, timing } from "../../lib/timing";
import { holdBack } from "../../lib/updater";
import { errorMessage, PermanentError } from "../../lib/util";
import type { JobContext } from "../../worker/handlers";
import { getModuleConfig } from "../config";
import { downloadBuild, identify, latestBuild, listBuilds, type Build } from "./papermc";
import { planSoftware } from "./plan";
import {
  getSoftware,
  listSoftware,
  markSoftwareChecked,
  updateSoftware,
  type Pending,
  type SoftwareRow,
} from "./store";

const BACKUP_TIMEOUT_MS = 30 * 60_000;
const label = (project: string, version: string, build: number | null) =>
  `${project === "paper" ? "Paper" : "Velocity"} ${version}${build === null ? "" : ` Build ${build}`}`;

// --- Aufgaben anlegen ---

export const enqueueSoftwareCheck = () =>
  enqueue({
    type: "software-check",
    title: "Paper- und Velocity-Builds prüfen",
    lockKey: "server-software",
    dedupeKey: "software-check",
    timeoutMs: 15 * 60_000,
  });

export const enqueueSoftwareDetect = (server: ServerRow) =>
  enqueue({
    type: "software-detect",
    title: `Server-Version von ${server.name} erkennen`,
    payload: { serverId: server.id },
    dedupeKey: `software-detect:${server.id}`,
    timeoutMs: 10 * 60_000,
  });

/** version und build legen das Ziel fest. Ohne build zählt der neueste passende Build dieser Version. */
export const enqueueSoftwareUpdate = (server: ServerRow, target: { version: string; build?: number; manual: boolean }) =>
  enqueue({
    type: "software-update",
    title: `${server.name} auf ${target.version}${target.build ? ` Build ${target.build}` : ""} aktualisieren`,
    payload: { serverId: server.id, ...target },
    // Immer nur ein Server zur Zeit
    lockKey: "server-software",
    dedupeKey: `software-update:${server.id}`,
    maxAttempts: 3,
    timeoutMs: BACKUP_TIMEOUT_MS + 2 * startTimeoutMs() + 10 * 60_000,
  });

// --- Erkennen und Prüfen ---

export async function detectSoftware(serverId: number, { log, checkpoint }: JobContext): Promise<void> {
  const [server, row] = await Promise.all([getServer(serverId), getSoftware(serverId)]);
  if (!server || !row) return;
  const file = (await listFiles(server.pelican_id, "/")).find((entry) => entry.is_file && entry.name === row.jar_name);
  if (!file) {
    const error = `${row.jar_name} liegt nicht im Hauptordner des Servers`;
    await updateSoftware(serverId, { version: null, build: null, last_error: error });
    throw new PermanentError(error);
  }
  await log(`Lade ${row.jar_name} und vergleiche die Prüfsumme`);
  const sha256 = createHash("sha256").update(await downloadFile(server.pelican_id, `/${row.jar_name}`)).digest("hex");
  const found = await identify(row.project, sha256, row.version, checkpoint);
  if (!found) {
    const error = `${row.jar_name} ist kein bekannter Build von ${row.project}. Ein erstes Update von Hand behebt das.`;
    await updateSoftware(serverId, { version: null, build: null, last_error: error });
    throw new PermanentError(error);
  }
  await updateSoftware(serverId, { ...found, last_error: null });
  await log(`Erkannt: ${label(row.project, found.version, found.build)}`);
  await enqueueSoftwareCheck();
}

const REASONS: Partial<Record<ReturnType<typeof planSoftware>, string>> = {
  unknown: "installierter Build unbekannt",
  manual: "Auto-Update ist aus",
  "no-canary": "kein Testserver mit Auto-Update für diese Version markiert",
  stage: "wartet auf den Testserver",
  skipped: "dieser Build wurde hier zurückgesetzt",
  blocked: "angehalten, der Testserver wurde zurückgesetzt",
  window: "wartet auf die erlaubte Uhrzeit",
};

export async function checkSoftware({ log }: Pick<JobContext, "log">): Promise<void> {
  const config = await getModuleConfig("server-updater");
  if (!config.enabled) return;

  const latest = new Map<string, { build: number | null; error: string | null }>();
  for (const row of await listSoftware()) {
    if (!row.version) continue;
    const key = `${row.project}:${row.version}`;
    if (!latest.has(key)) {
      try {
        const build = latestBuild(await listBuilds(row.project, row.version), config.allowUnstable);
        latest.set(key, { build: build?.id ?? null, error: null });
      } catch (error) {
        latest.set(key, { build: null, error: errorMessage(error) });
      }
    }
    const { build, error } = latest.get(key)!;
    // Bei einem Fehler den letzten bekannten Stand behalten
    await markSoftwareChecked(row.server_id, error ? row.latest_build : build, error);
  }

  const [rows, servers] = await Promise.all([listSoftware(), listServers()]);
  for (const row of rows) {
    const server = servers.find((entry) => entry.id === row.server_id);
    if (!server) continue;
    const decision = planSoftware(row, rows, servers);
    if (decision === "current") {
      await log(`${server.name}: ${label(row.project, row.version!, row.build)} ist aktuell`);
      continue;
    }
    // Der Austausch braucht einen Neustart. Ist der abgeschaltet, bleibt nur der Weg von Hand.
    const hold =
      decision !== "update"
        ? REASONS[decision]
        : server.auto_restart
          ? await holdBack(server)
          : "automatischer Neustart ist für diesen Server aus";
    if (hold) {
      await log(`${server.name}: ${hold}`);
      continue;
    }
    await enqueueSoftwareUpdate(server, { version: row.version!, build: row.latest_build!, manual: false });
    await log(`${server.name}: Update auf Build ${row.latest_build} eingeplant`);
  }
}

// --- Update ---

export async function updateServerSoftware(
  payload: { serverId: number; version: string; build?: number; manual: boolean },
  context: JobContext,
): Promise<void> {
  const [server, row] = await Promise.all([getServer(payload.serverId), getSoftware(payload.serverId)]);
  if (!server || !row || server.kind !== "managed") throw new PermanentError("Server ist nicht mehr eingerichtet");

  let updated = false;
  await withLock(serverLock(server.pelican_id), async () => {
    // Nach einem Absturz des Workers geht es dort weiter, wo der Tausch schon passiert ist
    const pending = row.pending
      ? (JSON.parse(row.pending) as Pending)
      : await prepareAndSwap(server, row, payload, context);
    updated = pending !== null && (await confirmOrRollback(server, row, pending, context));
  });
  if (updated && server.canary) await enqueueSoftwareCheck();
}

/** Alles bis zum Neustart. Scheitert etwas, ist der Server unverändert und ein neuer Versuch erlaubt. */
async function prepareAndSwap(
  server: ServerRow,
  row: SoftwareRow,
  target: { version: string; build?: number; manual: boolean },
  { log, checkpoint }: JobContext,
): Promise<Pending | null> {
  const config = await getModuleConfig("server-updater");
  if (!config.enabled) throw new PermanentError("Das Modul Server-Updater ist abgeschaltet");
  // Die Sperre gegen Versionssprünge sitzt bewusst auch hier und nicht nur in der Planung
  if (!target.manual && (target.version !== row.version || !row.auto_update)) {
    throw new PermanentError("Automatisch sind nur neue Builds derselben Minecraft-Version erlaubt");
  }
  if (await isStartCheckRunning(server.id)) throw new Error("Die Startprüfung nach einem Plugin-Austausch läuft noch");
  if ((await serverStatus(server.pelican_id)).state !== "running") {
    throw new PermanentError("Der Server läuft nicht. Ohne laufenden Server lässt sich das Update nicht prüfen.");
  }

  const builds = await listBuilds(row.project, target.version);
  const build = target.build ? builds.find((entry) => entry.id === target.build) : latestBuild(builds, config.allowUnstable);
  if (!build) throw new PermanentError(`Kein passender Build für ${label(row.project, target.version, target.build ?? null)}`);
  if (target.version === row.version && row.build === build.id) {
    await log("Dieser Build ist schon installiert");
    return null;
  }
  const files = await listFiles(server.pelican_id, "/");
  if (!files.some((file) => file.is_file && file.name === row.jar_name)) {
    throw new PermanentError(`${row.jar_name} liegt nicht im Hauptordner des Servers`);
  }

  // Wurde die JAR von Hand getauscht oder brach ein früherer Lauf genau beim Tausch ab, wäre "alte JAR" die falsche
  const expected = row.build === null ? null : await knownChecksum(row, builds, target.version);
  if (expected) {
    const current = createHash("sha256").update(await downloadFile(server.pelican_id, `/${row.jar_name}`)).digest("hex");
    if (current !== expected) {
      await updateSoftware(server.id, { build: null });
      await enqueueSoftwareDetect(server);
      throw new PermanentError(`${row.jar_name} ist nicht mehr der bekannte Build, die Version wird neu erkannt`);
    }
  }
  const logBefore = await readLatestLog(server.pelican_id);
  if (logBefore === null) throw new PermanentError("logs/latest.log ist nicht lesbar, das Update ließe sich nicht prüfen");
  const knownErrors = findLoadErrors(logBefore).map((error) => error.subject);

  await log(`Lade ${label(row.project, target.version, build.id)}`);
  const data = await downloadBuild(build);

  const name = `PluginSync vor ${label(row.project, target.version, build.id)}`;
  await log("Erstelle ein Backup in Pelican");
  const panelBackup = await makeBackup(server, name, checkpoint);
  checkpoint();

  await log("Tausche die Server-JAR");
  const [moved] = await swapFiles(server, {
    directory: "/",
    remove: [row.jar_name],
    add: {
      fileName: row.jar_name,
      size: data.length,
      place: () => uploadFile(server.pelican_id, "/", row.jar_name, data),
      discard: () => deleteFiles(server.pelican_id, "/", [row.jar_name]),
    },
  });
  const pending: Pending = {
    fromVersion: row.version ?? "unbekannt",
    fromBuild: row.build,
    toVersion: target.version,
    toBuild: build.id,
    jarBackup: moved.backupName,
    panelBackup,
    knownErrors,
    since: Date.now(),
  };
  await updateSoftware(server.id, { pending: JSON.stringify(pending) });
  return pending;
}

async function knownChecksum(row: SoftwareRow, builds: Build[], version: string): Promise<string | null> {
  const own = version === row.version ? builds : await listBuilds(row.project, row.version!);
  return own.find((entry) => entry.id === row.build)?.sha256 ?? null;
}

async function makeBackup(server: ServerRow, name: string, checkpoint: () => void): Promise<string> {
  let uuid: string;
  try {
    uuid = (await createPanelBackup(server.pelican_id, name)).uuid;
  } catch (error) {
    throw new Error(`Backup nicht möglich, deshalb kein Update. Ist das Backup-Limit des Servers größer als 0? (${errorMessage(error)})`);
  }
  const deadline = Date.now() + BACKUP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    checkpoint();
    const backup = await getPanelBackup(server.pelican_id, uuid).catch(() => null);
    if (backup?.completed_at) {
      if (backup.is_successful) return uuid;
      throw new Error("Das Backup in Pelican ist fehlgeschlagen, deshalb kein Update");
    }
    await sleep(timing.pollMs);
  }
  throw new Error("Das Backup in Pelican wurde nicht rechtzeitig fertig, deshalb kein Update");
}

/** Startet neu und prüft. Gibt true zurück, wenn der neue Build läuft. Wirft nach einem Rollback. */
async function confirmOrRollback(
  server: ServerRow,
  row: SoftwareRow,
  pending: Pending,
  { log }: JobContext,
): Promise<boolean> {
  const to = label(row.project, pending.toVersion, pending.toBuild);
  const problem = await restartAndCheck(server, pending, log).catch((error) => errorMessage(error));

  if (problem === null) {
    await updateSoftware(server.id, {
      version: pending.toVersion,
      build: pending.toBuild,
      verified_build: pending.toBuild,
      skipped_build: null,
      backup_uuid: pending.panelBackup,
      pending: null,
      last_error: null,
    });
    await log(`${to} läuft ohne Ladefehler`);
    // Aufräumen darf das gelungene Update nicht mehr zum Fehler machen
    await deleteBackupFiles(server, [pending.jarBackup]).catch((error) => log(`Alte JAR nicht gelöscht: ${errorMessage(error)}`));
    if (row.backup_uuid) {
      await deletePanelBackup(server.pelican_id, row.backup_uuid).catch((error) =>
        log(`Vorheriges Backup nicht gelöscht: ${errorMessage(error)}`),
      );
    }
    await notifyInfo(`${server.name} aktualisiert`, to);
    return true;
  }

  await log(`${problem}. Setze zurück.`);
  const notes = await undoUpdate(server, row, pending, log);
  const sameVersion = pending.toVersion === row.version;
  const message = [`${to}: ${problem}`, ...notes].join(". ");
  await updateSoftware(server.id, {
    ...(sameVersion ? { skipped_build: pending.toBuild } : {}),
    // Behalten statt löschen: Nach einem Fehlschlag wird das Backup vielleicht noch gebraucht
    ...(row.backup_uuid ? {} : { backup_uuid: pending.panelBackup }),
    pending: null,
    last_error: message,
  });
  await notifyProblem(`Update auf ${server.name} zurückgesetzt`, message);
  throw new PermanentError(message);
}

async function restartAndCheck(server: ServerRow, pending: Pending, log: JobContext["log"]): Promise<string | null> {
  await log("Starte neu und warte auf den Server");
  const since = Date.now();
  const { state } = await serverStatus(server.pelican_id);
  await power(server.pelican_id, state === "offline" || state === "stopped" ? "start" : "restart");
  const outcome = await waitForStart(server.pelican_id, since);
  if (outcome === "crashed") return "Server ist beim Start abgestürzt";
  if (outcome === "timeout") return "Server lief nach dem Zeitlimit nicht";

  await sleep(timing.settleMs);
  const content = await readLatestLog(server.pelican_id);
  if (content === null) return "logs/latest.log ist nicht lesbar, Ladefehler lassen sich nicht ausschließen";
  const errors = findLoadErrors(content).filter((error) => !pending.knownErrors.includes(error.subject));
  return errors.length ? `Plugin lädt nicht: ${errors[0].line.slice(0, 200)}` : null;
}

/**
 * Innerhalb derselben Minecraft-Version reicht die alte JAR. Nach einem Versionswechsel kann die Welt schon
 * umgewandelt sein, dann hilft nur das ganze Backup.
 */
async function undoUpdate(server: ServerRow, row: SoftwareRow, pending: Pending, log: JobContext["log"]): Promise<string[]> {
  const notes: string[] = [];
  let restored = false;
  if (pending.toVersion !== row.version) {
    try {
      await log("Versionswechsel: spiele das komplette Backup zurück");
      await restoreEverything(server, pending.panelBackup);
      notes.push("Backup vollständig zurückgespielt");
      restored = true;
    } catch (error) {
      notes.push(`Backup nicht zurückgespielt (${errorMessage(error)}), es liegt in Pelican bereit`);
    }
  }
  if (!restored) {
    try {
      await swapFiles(server, {
        directory: "/",
        remove: [row.jar_name],
        add: fromBackup(server, "/", pending.jarBackup, row.jar_name),
      }).then(([failed]) => deleteBackupFiles(server, [failed.backupName]).catch(() => undefined));
      notes.push("Alte Server-JAR wiederhergestellt");
    } catch (error) {
      notes.push(`Alte Server-JAR nicht wiederhergestellt: ${errorMessage(error)}`);
    }
  }
  try {
    const { state } = await serverStatus(server.pelican_id);
    const since = Date.now();
    await power(server.pelican_id, state === "offline" || state === "stopped" ? "start" : "restart");
    notes.push(
      (await waitForStart(server.pelican_id, since)) === "ok"
        ? "Server läuft wieder"
        : "Server läuft auch danach nicht, bitte nachsehen. Das Backup liegt in Pelican",
    );
  } catch (error) {
    notes.push(`Neustart fehlgeschlagen: ${errorMessage(error)}`);
  }
  for (const note of notes) await log(note);
  return notes;
}

async function restoreEverything(server: ServerRow, backup: string): Promise<void> {
  await power(server.pelican_id, "stop");
  if (!(await waitForStop(server.pelican_id, 90_000))) {
    await power(server.pelican_id, "kill");
    if (!(await waitForStop(server.pelican_id, 30_000))) throw new Error("Server lässt sich nicht stoppen");
  }
  // Nie bei laufendem Server und nie ohne nachweislich vollständiges Backup, denn dabei werden alle Dateien gelöscht
  if (!(await getPanelBackup(server.pelican_id, backup)).is_successful) throw new Error("Backup ist nicht vollständig");
  await restorePanelBackup(server.pelican_id, backup);
  const deadline = Date.now() + BACKUP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await sleep(timing.pollMs);
    const details = await serverDetails(server.pelican_id).catch(() => null);
    if (details && details.status === null) return;
  }
  throw new Error("Zurückspielen wurde nicht rechtzeitig fertig");
}
