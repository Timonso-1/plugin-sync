import { listAutoReverts, type AutoRevert } from "@/lib/db";
import { getJob, listJobLogs, type JobStatus } from "@/lib/jobs";
import { currentUser } from "@/lib/session";
import { STARTED_CLEANLY } from "@/lib/start-check";

export const dynamic = "force-dynamic";

export interface StartCheckState {
  status: JobStatus;
  /** clean: gestartet, reverted: zurückgesetzt, unclear: ohne Urteil beendet. Fehlt, solange die Prüfung läuft. */
  verdict?: "clean" | "reverted" | "unclear";
  /** Zurückgesetzte Plugins mit dem Grund. */
  reverted: AutoRevert[];
  /** Letzte Meldung aus dem Log. */
  message: string | null;
}

/** Stand einer Startprüfung. Die Seite zum Hochladen fragt damit nach, bis ein Ergebnis da ist. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return Response.json({ error: "Nicht angemeldet" }, { status: 401 });
  const serverId = Number((await params).id);
  const jobId = Number(new URL(request.url).searchParams.get("job"));
  const job = user.ability.canOn("view", serverId) && Number.isSafeInteger(jobId) && jobId > 0 ? await getJob(jobId) : null;
  // Andere Aufgaben gehen Leute ohne das Recht dafür nichts an
  if (!job || job.type !== "start-check" || (JSON.parse(job.payload) as { serverId?: number }).serverId !== serverId) {
    return Response.json({ error: "Prüfung nicht gefunden" }, { status: 404 });
  }

  const logs = await listJobLogs(job.id);
  const state: StartCheckState = { status: job.status, reverted: [], message: logs.at(-1)?.message ?? null };
  if (job.status === "success" || job.status === "error") {
    state.reverted = await listAutoReverts(serverId, job.created_at);
    if (state.reverted.length) state.verdict = "reverted";
    else state.verdict = logs.some((entry) => entry.message.startsWith(STARTED_CLEANLY)) ? "clean" : "unclear";
  }
  return Response.json(state);
}
