import { ListChecks } from "@/components/icons";
import Link from "next/link";
import { AutoRefresh } from "@/components/auto-refresh";
import { JobBadge } from "@/components/job-badge";
import { Alert, Card, Empty, PageHeader } from "@/components/ui";
import { hasActiveJobs, listJobs, overdueJobs } from "@/lib/jobs";
import { requireUser } from "@/lib/session";
import { formatDateTime } from "@/lib/util";

export const dynamic = "force-dynamic";
export const metadata = { title: "Aufgaben" };

export default async function JobsPage() {
  await requireUser();
  const [jobs, active, overdue] = await Promise.all([listJobs(), hasActiveJobs(), overdueJobs()]);

  return (
    <>
      <AutoRefresh active={active} />
      <PageHeader title="Aufgaben" subtitle="Was der Worker im Hintergrund erledigt" />
      <div className="stack page-body">
        {overdue > 0 && (
          <Alert tone="danger">
            {overdue} Aufgaben warten seit über zwei Minuten. Wahrscheinlich läuft der Worker nicht, sieh ins Server-Log.
          </Alert>
        )}
        <Card title="Letzte 100" flush>
          {jobs.length === 0 ? (
            <Empty icon={<ListChecks size={20} />} title="Noch keine Aufgaben" />
          ) : (
            <ul className="list">
              {jobs.map((job) => (
                <li key={job.id} className="list-row">
                  <div className="list-main">
                    <div className="list-title">
                      <Link href={`/jobs/${job.id}`}>{job.title}</Link>
                      <JobBadge status={job.status} />
                      {job.attempts > 1 && (
                        <span className="muted small">
                          Versuch {job.attempts} von {job.max_attempts}
                        </span>
                      )}
                    </div>
                    {job.error && <div className="list-sub text-danger">{job.error}</div>}
                  </div>
                  <span className="list-meta">{formatDateTime(job.started_at ?? job.created_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
