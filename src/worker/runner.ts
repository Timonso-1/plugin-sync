import { claimJob, finishJob, logJob, retryJob, type JobRow } from "../lib/jobs";
import { errorMessage, PermanentError } from "../lib/util";
import type { JobHandler } from "./handlers";

export class JobTimeoutError extends Error {
  constructor(ms: number) {
    super(`Zeitlimit von ${Math.round(ms / 60_000)} Minuten überschritten`);
  }
}

/** Wartezeit vor dem nächsten Versuch: 30 s, 1 min, 2 min, höchstens 10 min. */
export const backoffSeconds = (attempt: number) => Math.min(30 * 2 ** (attempt - 1), 600);

export async function runJob(job: JobRow, handler: JobHandler): Promise<void> {
  const deadline = Date.now() + job.timeout_ms;
  const context = {
    jobId: job.id,
    log: (message: string) => logJob(job.id, "info", message),
    // Kooperativ statt hart abgebrochen: Mitten in einem Dateitausch aufzuhören wäre schlimmer als eine Verspätung.
    // Hängen kann nichts, jede Anfrage hat ihr eigenes Zeitlimit.
    checkpoint: () => {
      if (Date.now() > deadline) throw new JobTimeoutError(job.timeout_ms);
    },
  };
  try {
    await handler(JSON.parse(job.payload) as Record<string, unknown>, context);
    await finishJob(job.id, null);
  } catch (error) {
    const message = errorMessage(error);
    await logJob(job.id, "error", message);
    if (job.attempts < job.max_attempts && !(error instanceof PermanentError)) {
      const delay = backoffSeconds(job.attempts);
      await logJob(job.id, "info", `Versuch ${job.attempts} von ${job.max_attempts}, nächster in ${delay} Sekunden`);
      await retryJob(job.id, message, delay);
    } else await finishJob(job.id, message);
  }
}

/** Arbeitet fällige Aufgaben ab, höchstens limit gleichzeitig. */
export class Runner {
  private readonly active = new Set<Promise<void>>();

  constructor(
    private readonly handlers: Record<string, JobHandler>,
    private readonly limit = 4,
  ) {}

  async tick(): Promise<void> {
    while (this.active.size < this.limit) {
      const job = await claimJob(Object.keys(this.handlers));
      if (!job) return;
      const run = runJob(job, this.handlers[job.type])
        .catch((error) => console.error(`[worker] Aufgabe ${job.id}:`, error))
        .finally(() => this.active.delete(run));
      this.active.add(run);
    }
  }

  async drain(): Promise<void> {
    await Promise.all(this.active);
  }
}
