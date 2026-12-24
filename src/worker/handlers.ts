import { runStartCheck } from "../lib/start-check";
import { runUpdateCheck, type UpdateOptions } from "../lib/updater";
import { cleanupPrServers, deletePr, deployPr, type DeleteReason } from "../modules/pr-server/service";
import { checkSoftware, detectSoftware, updateServerSoftware } from "../modules/server-updater/service";

export interface JobContext {
  jobId: number;
  log(message: string): Promise<void>;
  /** Wirft, sobald das Zeitlimit der Aufgabe überschritten ist. An sicheren Stellen aufrufen. */
  checkpoint(): void;
}

export type JobHandler = (payload: Record<string, unknown>, context: JobContext) => Promise<void>;

export const handlers: Record<string, JobHandler> = {
  "update-check": async (payload, { log }) => {
    const summary = await runUpdateCheck({ ...(payload as UpdateOptions), log });
    await log(
      `${summary.checked} geprüft, ${summary.updated.length} aktualisiert, ${summary.available.length} offen, ${summary.failed.length} Fehler`,
    );
    if (summary.failed.length) throw new Error(`Fehler bei ${summary.failed.join(", ")}`);
  },
  "start-check": (payload, context) => runStartCheck(Number(payload.serverId), context),

  "software-detect": (payload, context) => detectSoftware(Number(payload.serverId), context),
  "software-check": (_, context) => checkSoftware(context),
  "software-update": (payload, context) =>
    updateServerSoftware(payload as Parameters<typeof updateServerSoftware>[0], context),

  "pr-deploy": (payload, context) => deployPr(payload as { repo: string; number: number }, context),
  "pr-delete": (payload, context) => deletePr(payload as { id: number; reason: DeleteReason }, context),
  "pr-cleanup": (_, context) => cleanupPrServers(context),
};
