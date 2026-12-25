import { createHash } from "node:crypto";
import { execute, query } from "./database";

export type JobStatus = "queued" | "running" | "success" | "error";

export interface JobRow {
  id: number;
  type: string;
  title: string;
  payload: string;
  status: JobStatus;
  lock_key: string | null;
  attempts: number;
  max_attempts: number;
  timeout_ms: number;
  run_after: string;
  error: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface JobLogRow {
  id: number;
  level: "info" | "error";
  message: string;
  created_at: string;
}

export interface NewJob {
  type: string;
  title: string;
  payload?: Record<string, unknown>;
  /** Aufgaben mit demselben Schlüssel laufen nie gleichzeitig. */
  lockKey?: string;
  /** Wartet bereits eine Aufgabe mit diesem Schlüssel, entsteht keine zweite. */
  dedupeKey?: string;
  maxAttempts?: number;
  timeoutMs?: number;
  delaySeconds?: number;
}

/** Passt in die Spalte dedupe_key. Längere Schlüssel würde INSERT IGNORE abschneiden. */
function fitKey(key: string): string {
  return key.length <= 191 ? key : `${key.slice(0, 126)}:${createHash("sha256").update(key).digest("hex")}`;
}

/** Legt eine Aufgabe für den Worker an. Gibt null zurück, wenn schon eine gleiche wartet. */
export async function enqueue(job: NewJob): Promise<number | null> {
  const result = await execute(
    `INSERT IGNORE INTO jobs (type, title, payload, lock_key, dedupe_key, max_attempts, timeout_ms, run_after, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP() + INTERVAL ? SECOND, UTC_TIMESTAMP())`,
    [
      job.type,
      job.title.slice(0, 255),
      JSON.stringify(job.payload ?? {}),
      job.lockKey ?? null,
      job.dedupeKey ? fitKey(job.dedupeKey) : null,
      job.maxAttempts ?? 1,
      job.timeoutMs ?? 10 * 60_000,
      job.delaySeconds ?? 0,
    ],
  );
  return result.affectedRows ? result.insertId : null;
}

/** Wartende Aufgabe zu einem dedupeKey, falls es eine gibt. */
export async function findQueuedJob(dedupeKey: string): Promise<number | null> {
  return (await query<{ id: number }>("SELECT id FROM jobs WHERE dedupe_key = ?", [fitKey(dedupeKey)]))[0]?.id ?? null;
}

/** Holt die nächste fällige Aufgabe. Darf nur vom einen aktiven Worker aufgerufen werden. */
export async function claimJob(types: string[]): Promise<JobRow | null> {
  if (!types.length) return null;
  const [job] = await query<JobRow>(
    `SELECT * FROM jobs j WHERE j.status = 'queued' AND j.run_after <= UTC_TIMESTAMP()
       AND j.type IN (${types.map(() => "?").join(", ")})
       AND (j.lock_key IS NULL OR NOT EXISTS (
         SELECT 1 FROM jobs r WHERE r.status = 'running' AND r.lock_key = j.lock_key))
     ORDER BY j.run_after, j.id LIMIT 1`,
    types,
  );
  if (!job) return null;
  await execute(
    `UPDATE jobs SET status = 'running', dedupe_key = NULL, attempts = attempts + 1, started_at = UTC_TIMESTAMP(),
       error = NULL WHERE id = ?`,
    [job.id],
  );
  return { ...job, status: "running", attempts: job.attempts + 1 };
}

export async function finishJob(id: number, error: string | null): Promise<void> {
  await execute("UPDATE jobs SET status = ?, error = ?, finished_at = UTC_TIMESTAMP() WHERE id = ?", [
    error === null ? "success" : "error",
    error,
    id,
  ]);
}

export async function retryJob(id: number, error: string, delaySeconds: number): Promise<void> {
  await execute(
    "UPDATE jobs SET status = 'queued', error = ?, run_after = UTC_TIMESTAMP() + INTERVAL ? SECOND WHERE id = ?",
    [error, delaySeconds, id],
  );
}

/** Beim Start des Workers: Was noch als laufend gilt, wurde durch einen Absturz oder ein Deploy unterbrochen. */
export async function recoverJobs(): Promise<number> {
  const interrupted = await query<JobRow>("SELECT * FROM jobs WHERE status = 'running'");
  for (const job of interrupted) {
    const message = "Durch einen Neustart des Workers unterbrochen";
    await logJob(job.id, "error", message);
    if (job.attempts < job.max_attempts) await retryJob(job.id, message, 5);
    else await finishJob(job.id, message);
  }
  return interrupted.length;
}

export async function logJob(jobId: number, level: JobLogRow["level"], message: string): Promise<void> {
  await execute("INSERT INTO job_logs (job_id, level, message, created_at) VALUES (?, ?, ?, UTC_TIMESTAMP())", [
    jobId,
    level,
    message.slice(0, 5000),
  ]);
}

export function listJobs(limit = 100): Promise<JobRow[]> {
  return query<JobRow>("SELECT * FROM jobs ORDER BY id DESC LIMIT ?", [limit]);
}

export async function getJob(id: number): Promise<JobRow | null> {
  return (await query<JobRow>("SELECT * FROM jobs WHERE id = ?", [id]))[0] ?? null;
}

export function listJobLogs(jobId: number): Promise<JobLogRow[]> {
  return query<JobLogRow>("SELECT * FROM job_logs WHERE job_id = ? ORDER BY id", [jobId]);
}

/** Geplante Aufgaben, die länger überfällig sind, deuten auf einen fehlenden Worker hin. */
export async function overdueJobs(): Promise<number> {
  const [row] = await query<{ total: number }>(
    `SELECT COUNT(*) AS total FROM jobs WHERE status = 'queued' AND run_after < UTC_TIMESTAMP() - INTERVAL 2 MINUTE
       AND NOT EXISTS (SELECT 1 FROM jobs r WHERE r.status = 'running')`,
  );
  return Number(row.total);
}

export async function hasActiveJobs(): Promise<boolean> {
  const [row] = await query<{ total: number }>(
    "SELECT COUNT(*) AS total FROM jobs WHERE status = 'running' OR (status = 'queued' AND run_after <= UTC_TIMESTAMP() + INTERVAL 30 SECOND)",
  );
  return Number(row.total) > 0;
}

/** Erledigte Routineaufgaben nach einer Woche entfernen, Fehler nach 30 Tagen. */
export async function pruneJobs(): Promise<void> {
  await execute("DELETE FROM jobs WHERE status = 'success' AND finished_at < UTC_TIMESTAMP() - INTERVAL 7 DAY");
  await execute("DELETE FROM jobs WHERE status = 'error' AND finished_at < UTC_TIMESTAMP() - INTERVAL 30 DAY");
}
