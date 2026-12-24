import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/auto-refresh";
import { JobBadge } from "@/components/job-badge";
import { NoAccess } from "@/components/no-access";
import { Card, Empty, PageHeader } from "@/components/ui";
import { getJob, listJobLogs } from "@/lib/jobs";
import { requireUser } from "@/lib/session";
import { formatDateTime } from "@/lib/util";

export const dynamic = "force-dynamic";
export const metadata = { title: "Aufgabe" };

export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
  const { ability } = await requireUser();
  if (!ability.can("viewSystem")) return <NoAccess />;
  const id = Number((await params).id);
  const job = Number.isSafeInteger(id) && id > 0 ? await getJob(id) : null;
  if (!job) notFound();
  const logs = await listJobLogs(job.id);

  return (
    <div className="page">
      <AutoRefresh active={job.status === "running" || job.status === "queued"} everyMs={2_000} />
      <PageHeader
        title={job.title}
        subtitle={`Angelegt ${formatDateTime(job.created_at)}, Versuch ${job.attempts} von ${job.max_attempts}, Zeitlimit ${Math.round(job.timeout_ms / 60_000)} Min.`}
        aside={<JobBadge status={job.status} />}
      />
      <div className="stack">
        <Card title="Log" flush>
          {logs.length === 0 ? (
            <Empty title={job.status === "queued" ? "Wartet auf den Worker" : "Keine Einträge"} />
          ) : (
            <ol className="job-log">
              {logs.map((entry) => (
                <li key={entry.id} className={entry.level === "error" ? "text-danger" : undefined}>
                  <time className="muted">{formatDateTime(entry.created_at)}</time>
                  <span>{entry.message}</span>
                </li>
              ))}
            </ol>
          )}
        </Card>
        <Link href="/jobs" className="small muted">
          Zurück zu allen Aufgaben
        </Link>
      </div>
    </div>
  );
}
