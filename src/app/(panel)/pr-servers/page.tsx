import { GitPullRequest, RefreshCw, Trash2 } from "@/components/icons";
import Link from "next/link";
import { deletePrServer, redeployPrServer } from "@/app/module-actions";
import { ActionButton } from "@/components/action-button";
import { AutoRefresh } from "@/components/auto-refresh";
import { NoAccess } from "@/components/no-access";
import { Alert, Badge, Card, Empty, PageHeader, type Tone } from "@/components/ui";
import { hasActiveJobs } from "@/lib/jobs";
import { requireUser } from "@/lib/session";
import { formatDateTime } from "@/lib/util";
import { getModuleConfig } from "@/modules/config";
import { listPrServers, type PrStatus } from "@/modules/pr-server/store";

export const dynamic = "force-dynamic";
export const metadata = { title: "PR-Testserver" };

const STATUS: Record<PrStatus, { tone: Tone; label: string }> = {
  waiting: { tone: "neutral", label: "Wartet auf Platz" },
  creating: { tone: "info", label: "Wird eingerichtet" },
  running: { tone: "success", label: "Läuft" },
  failed: { tone: "danger", label: "Fehler" },
  deleted: { tone: "neutral", label: "Gelöscht" },
};

export default async function PrServersPage() {
  const { ability } = await requireUser();
  if (!ability.can("managePrServers")) return <NoAccess />;
  const [config, rows, active] = await Promise.all([getModuleConfig("pr-server"), listPrServers(), hasActiveJobs()]);

  return (
    <div className="page">
      <AutoRefresh active={active} />
      <PageHeader title="PR-Testserver" subtitle={`Jeder Pull Request bekommt einen eigenen Server zum Ausprobieren, höchstens ${config.maxServers} gleichzeitig`} />
      <div className="stack">
        {!config.enabled && (
          <Alert tone="info">
            PR-Testserver sind ausgeschaltet. Bestehende Testserver laufen noch ab und werden gelöscht.{" "}
            <Link href="/settings">Einstellungen</Link>
          </Alert>
        )}
        <Card title="Pull Requests" flush>
          {rows.length === 0 ? (
            <Empty icon={<GitPullRequest size={20} />} title="Noch keine Testserver">
              Sobald ein Actions-Lauf für einen freigegebenen PR fertig ist, entsteht hier ein Server.
            </Empty>
          ) : (
            <ul className="list">
              {rows.map((row) => (
                <li key={row.id} className="list-row">
                  <div className="list-main">
                    <div className="list-title">
                      <a href={`https://github.com/${row.repo}/pull/${row.pr_number}`} target="_blank" rel="noreferrer">
                        {row.repo}#{row.pr_number}
                      </a>
                      <Badge tone={STATUS[row.status].tone}>{STATUS[row.status].label}</Badge>
                    </div>
                    <div className="list-sub">
                      {row.title} · {row.author} · <span className="mono">{row.head_sha.slice(0, 7)}</span>
                    </div>
                    {row.address && <div className="list-sub mono">{row.address}</div>}
                    {row.error && <div className="list-sub text-danger">{row.error}</div>}
                    {row.status !== "deleted" && row.expires_at && (
                      <div className="list-sub">Läuft ab {formatDateTime(row.expires_at)}</div>
                    )}
                  </div>
                  {row.status !== "deleted" && (
                    <div className="row-actions">
                      <ActionButton action={redeployPrServer.bind(null, row.id)} variant="secondary">
                        <RefreshCw size={13} /> Neu aufsetzen
                      </ActionButton>
                      <ActionButton
                        action={deletePrServer.bind(null, row.id)}
                        variant="ghost"
                        title="Testserver löschen"
                        confirm={{
                          title: "Testserver löschen?",
                          text: `Der Server zu ${row.repo}#${row.pr_number} wird mit Welt, Dateien und Datenbank gelöscht.`,
                          label: "Löschen",
                          danger: true,
                        }}
                      >
                        <Trash2 size={14} />
                      </ActionButton>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
