import { ScrollText } from "@/components/icons";
import { DataTable } from "@/components/data-table";
import { FilterForm } from "@/components/filter-form";
import { NoAccess } from "@/components/no-access";
import { Pager } from "@/components/pager";
import { SectionTabs } from "@/components/section-tabs";
import { Badge, Card, Empty, PageHeader, type Tone } from "@/components/ui";
import { AUDIT_ACTIONS, countAudit, listAudit, type AuditAction } from "@/lib/audit";
import { requireUser } from "@/lib/session";
import { formatDateTime } from "@/lib/util";

export const dynamic = "force-dynamic";
export const metadata = { title: "Wer hat was getan" };

const PAGE_SIZE = 20;
type Search = Promise<Record<string, string | string[] | undefined>>;
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";

export default async function AuditPage({ searchParams }: { searchParams: Search }) {
  const { ability } = await requireUser();
  if (!ability.can("viewSystem")) return <NoAccess />;
  const params = await searchParams;
  const search = first(params.q).trim().slice(0, 100);
  const total = await countAudit(search);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const wanted = Number(first(params.page));
  const page = Number.isSafeInteger(wanted) && wanted > 0 ? Math.min(wanted, pages) : 1;
  const rows = await listAudit(PAGE_SIZE, (page - 1) * PAGE_SIZE, search);
  const link = (target: number) => `/audit?${new URLSearchParams({ ...(search && { q: search }), page: String(target) })}`;

  return (
    <div className="page">
      <PageHeader title="Verlauf" subtitle="Anmeldungen und alles, was jemand im Panel geändert hat. Einträge bleiben 180 Tage." />
      <SectionTabs />
      <Card flush>
        <FilterForm action="/audit">
          <input type="search" name="q" placeholder="Person oder Name suchen" defaultValue={search} aria-label="Person oder Name suchen" />
          <span className="toolbar-end muted small">{`${total} Einträge`}</span>
        </FilterForm>
        <DataTable
          columns={[
            { key: "actor", label: "Person" },
            { key: "action", label: "Was" },
            { key: "target", label: "Betrifft", wide: true },
            { key: "time", label: "Zeit", align: "end", wide: true },
          ]}
          rows={rows.map((row) => {
            const known = AUDIT_ACTIONS[row.action as AuditAction] as { label: string; tone: Tone } | undefined;
            return {
              id: row.id,
              cells: {
                actor: (
                  <div className="cell-main">
                    <strong>{row.actor_name}</strong>
                    <span className="mono">{row.actor}</span>
                  </div>
                ),
                action: <Badge tone={known?.tone}>{known?.label ?? row.action}</Badge>,
                target: row.target ?? <span className="faint">–</span>,
                time: <span className="muted">{formatDateTime(row.created_at)}</span>,
              },
            };
          })}
          empty={<Empty icon={<ScrollText size={20} />} title="Keine Einträge" />}
        />
        <Pager page={page} pages={pages} href={link} />
      </Card>
    </div>
  );
}
