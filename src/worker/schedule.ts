import { getServer, listStartChecks } from "../lib/db";
import { enqueueStartCheck } from "../lib/deploy";
import { pruneAudit } from "../lib/audit";
import { enqueue, pruneJobs } from "../lib/jobs";
import { enqueueUpdateCheck } from "../lib/updater";
import { getModuleConfig } from "../modules/config";
import { listActive } from "../modules/pr-server/store";
import { enqueueSoftwareCheck } from "../modules/server-updater/service";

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

async function softwareCheck(): Promise<void> {
  if ((await getModuleConfig("server-updater")).enabled) await enqueueSoftwareCheck();
}

async function prCleanup(): Promise<void> {
  if (!(await listActive()).length) return;
  await enqueue({ type: "pr-cleanup", title: "PR-Testserver aufräumen", dedupeKey: "pr-cleanup", lockKey: "pr-cleanup" });
}

export const schedules: Schedule[] = [
  { name: "update-check", everyMs: updateInterval, firstMs: MINUTE, run: () => enqueueUpdateCheck() },
  { name: "start-checks", everyMs: () => 5 * MINUTE, firstMs: 10_000, run: resumeStartChecks },
  { name: "software-check", everyMs: () => 60 * MINUTE, firstMs: 2 * MINUTE, run: softwareCheck },
  { name: "pr-cleanup", everyMs: () => 10 * MINUTE, firstMs: MINUTE, run: prCleanup },
  { name: "prune-jobs", everyMs: () => 24 * 60 * MINUTE, firstMs: 5 * MINUTE, run: pruneJobs },
  { name: "prune-audit", everyMs: () => 24 * 60 * MINUTE, firstMs: 6 * MINUTE, run: pruneAudit },
];
