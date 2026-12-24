import {
  clearRestartFlag,
  deleteStartCheck,
  getServer,
  listStartChecks,
  markVerified,
  type ServerRow,
  type StartCheckRow,
} from "./db";
import { revertDeploy } from "./deploy";
import { serverLock, withLock } from "./lock";
import { notifyProblem } from "./notify";
import { power, serverStatus } from "./pelican";
import { concerns, findLoadErrors, readLatestLog } from "./server-log";
import { startedAt, waitForStart } from "./start";
import { sleep, startTimeoutMs, timing } from "./timing";
import { enqueueUpdateCheck } from "./updater";
import { errorMessage, parseDbDate } from "./util";

/** Beginnt die Meldung im Log, an der die Oberfläche einen guten Start erkennt. */
export const STARTED_CLEANLY = "Sauber gestartet";

export interface CheckContext {
  log(message: string): Promise<void>;
  /** Wirft, wenn die Aufgabe ihr Zeitlimit überschritten hat. */
  checkpoint(): void;
}

const createdAt = (row: StartCheckRow) => parseDbDate(row.created_at).getTime();

/**
 * Prüft nach einem Austausch, ob der Server startet und die neuen Plugins lädt.
 * Bei einem Fehler kommt die alte Version zurück und der Server startet noch einmal neu.
 */
export async function runStartCheck(serverId: number, { log, checkpoint }: CheckContext): Promise<void> {
  const server = await getServer(serverId);
  let rows = await listStartChecks(serverId);
  if (!server || !rows.length) return;

  const since = Math.max(...rows.map(createdAt));
  // Nach einem Absturz des Workers ist ein alter Neustart kein Beleg mehr: Der Server könnte von Hand gestoppt sein
  const awaited = rows.some((row) => row.restarted) && Date.now() - since < startTimeoutMs();

  if (awaited) {
    await log(`Warte, bis ${server.name} wieder läuft`);
    const outcome = await waitForStart(server.pelican_id, since, checkpoint);
    if (outcome !== "ok") {
      const reason = outcome === "crashed" ? "Server ist beim Start abgestürzt" : "Server lief nach dem Zeitlimit nicht";
      if (!rows.every((row) => row.was_running)) {
        // Pelican erkennt "gestartet" über die Done-Meldung des Eggs. Passt sie nicht, steht jeder Server auf "startet".
        await log(`${reason}, er galt aber schon vorher nicht als laufend. Kein Rollback, bitte die Done-Meldung im Egg prüfen.`);
        for (const row of rows) await deleteStartCheck(serverId, row.plugin_name);
        return;
      }
      await log(`${reason}, setze ${rows.map((row) => row.plugin_name).join(", ")} zurück`);
      await revert(server, rows, reason, true, { log, checkpoint });
      return;
    }
  } else {
    const start = startedAt(await serverStatus(server.pelican_id));
    rows = rows.filter((row) => start !== null && start >= createdAt(row) - 1000);
    if (!rows.length) {
      await clearRestartFlag(serverId);
      await log(`${server.name} wurde seit dem Austausch noch nicht gestartet, Prüfung folgt später`);
      return;
    }
  }

  await sleep(timing.settleMs);
  const content = await readLatestLog(server.pelican_id);
  if (content === null) await log("logs/latest.log ist nicht lesbar, geprüft wurde nur, ob der Server läuft");
  const errors = content === null ? [] : findLoadErrors(content);

  const failed = rows.flatMap((row) => {
    const error = errors.find((entry) => concerns(entry, row));
    return error ? [{ row, error }] : [];
  });
  const good = rows.filter((row) => !failed.some((entry) => entry.row === row));

  const verified = new Set<number>();
  for (const row of good) {
    for (const pluginId of await markVerified(serverId, row.plugin_name)) verified.add(pluginId);
    await deleteStartCheck(serverId, row.plugin_name);
  }
  if (good.length) await log(`${STARTED_CLEANLY}: ${good.map((row) => row.plugin_name).join(", ")}`);

  for (const { row, error } of failed) await log(`${row.plugin_name} lädt nicht: ${error.line}`);
  if (failed.length) {
    await revert(
      server,
      failed.map((entry) => entry.row),
      `Plugin lädt nicht: ${failed[0].error.line.slice(0, 200)}`,
      Boolean(server.auto_restart) || failed.some((entry) => entry.row.restarted),
      { log, checkpoint },
    );
  }

  // Der Testserver ist durch, jetzt sind die übrigen an der Reihe
  if (server.canary && verified.size) {
    await enqueueUpdateCheck({ pluginIds: [...verified] }, `Ausrollen nach Test auf ${server.name}`);
  }
}

async function revert(
  server: ServerRow,
  rows: StartCheckRow[],
  reason: string,
  restart: boolean,
  { log, checkpoint }: CheckContext,
): Promise<void> {
  const notes: string[] = [];
  let restartedAt = 0;
  await withLock(serverLock(server.pelican_id), async () => {
    for (const row of rows) {
      const outcome = await revertDeploy(server, row, reason);
      const what = row.replaced ? "alte Version wiederhergestellt" : "wieder entfernt";
      notes.push(`${row.plugin_name}: ${outcome.status === "success" ? what : (outcome.message ?? "Fehler")}`);
      // Auch bei einem Fehler entfernen, sonst wiederholt sich der vergebliche Versuch endlos
      await deleteStartCheck(server.id, row.plugin_name);
    }
    if (!restart) return;
    try {
      const { state } = await serverStatus(server.pelican_id);
      restartedAt = Date.now();
      await power(server.pelican_id, state === "offline" || state === "stopped" ? "start" : "restart");
    } catch (error) {
      restartedAt = 0;
      notes.push(`Neustart fehlgeschlagen: ${errorMessage(error)}`);
    }
  });

  if (restartedAt) {
    const outcome = await waitForStart(server.pelican_id, restartedAt, checkpoint);
    notes.push(outcome === "ok" ? "Server läuft wieder" : "Server läuft auch danach nicht, bitte nachsehen");
  }
  for (const note of notes) await log(note);
  await notifyProblem(`Zurückgesetzt auf ${server.name}`, [reason, ...notes].join("\n"));
}
