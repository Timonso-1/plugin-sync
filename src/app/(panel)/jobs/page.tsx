import { CircleCheck, Clock, ListChecks, RefreshCw, TriangleAlert } from "@/components/icons";
import Link from "next/link";
import { AutoRefresh } from "@/components/auto-refresh";
import { DataTable } from "@/components/data-table";
import { JobBadge } from "@/components/job-badge";
import { NoAccess } from "@/components/no-access";
import { SectionTabs } from "@/components/section-tabs";
import { StatCards } from "@/components/stat-cards";
import { Alert, Card, Empty, PageHeader } from "@/components/ui";
import { hasActiveJobs, listJobs, overdueJobs, type JobStatus } from "@/lib/jobs";
import { requireUser } from "@/lib/session";
import { formatDateTime, parseDbDate } from "@/lib/util";

export const dynamic = "force-dynamic";
export const metadata = { title: "Hintergrund" };

export default async function JobsPage() {
  const { ability } = await requireUser();
  if (!ability.can("viewSystem")) return <NoAccess />;
  const [jobs, active, overdue] = await Promise.all([listJobs(), hasActiveJobs(), overdueJobs()]);
  const count = (status: JobStatus) => jobs.filter((job) => job.status === status).length;

  return (
    <div className="page">
      <AutoRefresh active={active} />
      <PageHeader title="Verlauf" subtitle="Was PluginSync von selbst erledigt, zum Beispiel Update-Checks und Startprüfungen" />
      <SectionTabs />
      {overdue > 0 && (
        <Alert tone="danger">
          {overdue} Aufgaben warten seit über zwei Minuten. Wahrscheinlich läuft der Worker nicht, also der Teil von PluginSync, der im Hintergrund arbeitet. Der Grund steht im Log des Containers.
        </Alert>
      )}
      <StatCards
        cards={[
          { label: "Laufen gerade", value: count("running"), icon: <RefreshCw size={18} />, tone: "info" },
          { label: "Warten", value: count("queued"), icon: <Clock size={18} /> },
          { label: "Fertig", value: count("success"), icon: <CircleCheck size={18} />, tone: "success" },
          {
            label: "Fehlgeschlagen",
            value: count("error"),
            icon: <TriangleAlert size={18} />,
            tone: count("error") > 0 ? "danger" : "neutral",
          },
        ]}
      />
      <Card title="Letzte 100 Aufgaben" subtitle="Ein Klick zeigt das Log" flush>
        <DataTable
          searchLabel="Aufgabe suchen"
          columns={[
            { key: "title", label: "Aufgabe", sortable: true },
            { key: "status", label: "Status", sortable: true },
            { key: "time", label: "Zeit", align: "end", sortable: true, wide: true },
          ]}
          rows={jobs.map((job) => {
            const time = job.started_at ?? job.created_at;
            return {
              id: job.id,
              href: `/jobs/${job.id}`,
              text: `${job.title} ${job.error ?? ""}`,
              sort: { title: job.title, status: job.status, time: parseDbDate(time).getTime() },
              cells: {
                title: (
                  <div className="cell-main">
                    <Link href={`/jobs/${job.id}`}>{job.title}</Link>
                    {job.error && <span className="text-danger">{job.error}</span>}
                    {job.attempts > 1 && <span>{`Versuch ${job.attempts} von ${job.max_attempts}`}</span>}
                  </div>
                ),
                status: <JobBadge status={job.status} />,
                time: <span className="muted">{formatDateTime(time)}</span>,
              },
            };
          })}
          empty={<Empty icon={<ListChecks size={20} />} title="Noch keine Aufgaben" />}
        />
      </Card>
    </div>
  );
}
