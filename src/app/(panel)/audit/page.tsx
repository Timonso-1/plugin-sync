import { ScrollText } from "@/components/icons";
import { Pager } from "@/components/pager";
import { Badge, Card, Empty, PageHeader, type Tone } from "@/components/ui";
import { AUDIT_ACTIONS, countAudit, listAudit, type AuditAction } from "@/lib/audit";
import { requireUser } from "@/lib/session";
import { formatDateTime } from "@/lib/util";

export const dynamic = "force-dynamic";
export const metadata = { title: "Protokoll" };

const PAGE_SIZE = 50;

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ page?: string | string[] }> }) {
  await requireUser();
  const total = await countAudit();
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const wanted = Number((await searchParams).page);
  const page = Number.isSafeInteger(wanted) && wanted > 0 ? Math.min(wanted, pages) : 1;
  const rows = await listAudit(PAGE_SIZE, (page - 1) * PAGE_SIZE);

  return (
    <>
      <PageHeader title="Protokoll" subtitle="Wer sich angemeldet und was ausgelöst hat, 180 Tage lang" />
      <div className="stack page-body">
        <Card title="Einträge" subtitle={`${total} insgesamt`} flush>
          {rows.length === 0 ? (
            <Empty icon={<ScrollText size={20} />} title="Noch keine Einträge">
              Ab jetzt wird hier jede Änderung festgehalten.
            </Empty>
          ) : (
            <ul className="list">
              {rows.map((row) => {
                const known = AUDIT_ACTIONS[row.action as AuditAction] as { label: string; tone: Tone } | undefined;
                return (
                  <li key={row.id} className="list-row">
                    <div className="list-main">
                      <div className="list-title">
                        {row.actor_name}
                        <Badge tone={known?.tone}>{known?.label ?? row.action}</Badge>
                      </div>
                      {row.target && <div className="list-sub">{row.target}</div>}
                      <div className="list-sub mono faint">{row.actor}</div>
                    </div>
                    <span className="list-meta">{formatDateTime(row.created_at)}</span>
                  </li>
                );
              })}
            </ul>
          )}
          <Pager page={page} pages={pages} href={(target) => (target > 1 ? `/audit?page=${target}` : "/audit")} />
        </Card>
      </div>
    </>
  );
}
