import { getServer, listStartChecks } from "../lib/db";
import { enqueueStartCheck } from "../lib/deploy";
import { pruneJobs } from "../lib/jobs";
import { enqueueUpdateCheck } from "../lib/updater";

export interface Schedule {
  name: string;
  /** 0 schaltet ab. */
  everyMs(): number;
  /** Abstand zum Start des Workers. */
  firstMs: number;
  run(): Promise<unknown>;
}

const MINUTE = 60_000;

function updateInterval(): number {
  const minutes = Number(process.env.UPDATE_INTERVAL_MINUTES ?? 30);
  return Number.isFinite(minutes) && minutes > 0 ? minutes * MINUTE : 0;
}

/** Server, die von Hand oder erst später starten, holen ihre Prüfung hier nach. */
async function resumeStartChecks(): Promise<void> {
  for (const serverId of new Set((await listStartChecks()).map((row) => row.server_id))) {
    const server = await getServer(serverId);
    if (server) await enqueueStartCheck(server);
  }
}

export const schedules: Schedule[] = [
  { name: "update-check", everyMs: updateInterval, firstMs: MINUTE, run: () => enqueueUpdateCheck() },
  { name: "start-checks", everyMs: () => 5 * MINUTE, firstMs: 10_000, run: resumeStartChecks },
  { name: "prune-jobs", everyMs: () => 24 * 60 * MINUTE, firstMs: 5 * MINUTE, run: pruneJobs },
];
