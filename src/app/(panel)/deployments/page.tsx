import { History, Undo2 } from "@/components/icons";
import Link from "next/link";
import { rollbackBackup } from "@/app/actions";
import { ActionButton } from "@/components/action-button";
import { Badge, Card, Empty, PageHeader, StatusBadge } from "@/components/ui";
import { countDeployments, listBackups, listDeployments, listServers, type DeploymentFilter } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { formatDateTime } from "@/lib/util";

export const dynamic = "force-dynamic";
export const metadata = { title: "Verlauf" };

const PAGE_SIZE = 50;

type Search = Promise<Record<string, string | string[] | undefined>>;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
const isStatus = (value: string): value is "success" | "skipped" | "error" =>
  ["success", "skipped", "error"].includes(value);

function positive(value: string): number | undefined {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : undefined;
}

export default async function DeploymentsPage({ searchParams }: { searchParams: Search }) {
  await requireUser();
  const params = await searchParams;
  const status = first(params.status);
  const filter: DeploymentFilter = {
    serverId: positive(first(params.server)),
    status: isStatus(status) ? status : undefined,
    search: first(params.q).trim().slice(0, 100) || undefined,
  };

  const [servers, backups, total] = await Promise.all([listServers(), listBackups(), countDeployments(filter)]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(positive(first(params.page)) ?? 1, pages);
  const deployments = await listDeployments(PAGE_SIZE, (page - 1) * PAGE_SIZE, filter);
  const serverNames = new Map(servers.map((server) => [server.id, server.name]));

  const pageLink = (target: number) => {
    const query = new URLSearchParams();
    if (filter.serverId) query.set("server", String(filter.serverId));
    if (filter.status) query.set("status", filter.status);
    if (filter.search) query.set("q", filter.search);
    if (target > 1) query.set("page", String(target));
    return `/deployments?${query}`;
  };

  return (
    <>
      <PageHeader title="Verlauf" subtitle="Alle Aktionen und gesicherte alte Versionen" />

      <div className="grid-main">
        <Card title="Aktionen" subtitle={`${total} Einträge`} flush>
          <form className="filter" action="/deployments">
            <input name="q" placeholder="Plugin suchen" defaultValue={filter.search} aria-label="Plugin suchen" />
            <select name="server" defaultValue={filter.serverId ?? ""} aria-label="Server">
              <option value="">Alle Server</option>
              {servers.map((server) => (
                <option key={server.id} value={server.id}>
                  {server.name}
                </option>
              ))}
            </select>
            <select name="status" defaultValue={filter.status ?? ""} aria-label="Status">
              <option value="">Jeder Status</option>
              <option value="success">Erfolgreich</option>
              <option value="skipped">Übersprungen</option>
              <option value="error">Fehler</option>
            </select>
            <button type="submit" className="btn btn-secondary">
              Filtern
            </button>
          </form>

          {deployments.length === 0 ? (
            <Empty icon={<History size={20} />} title="Keine Einträge" />
          ) : (
            <ul className="list">
              {deployments.map((entry) => (
                <li key={entry.id} className="list-row">
                  <div className="list-main">
                    <div className="list-title">
                      {entry.plugin_name}
                      <StatusBadge status={entry.status} action={entry.action} />
                      {entry.trigger === "auto" && <Badge tone="info">Auto</Badge>}
                    </div>
                    <div className="list-sub">
                      {entry.server_name}
                      {entry.version && ` · ${entry.version}`}
                      {entry.file_name && (
                        <>
                          {" · "}
                          <span className="mono">{entry.file_name}</span>
                        </>
                      )}
                      {entry.removed && ` · ersetzt ${entry.removed}`}
                    </div>
                    {entry.message && (
                      <div className={`list-sub ${entry.status === "error" ? "text-danger" : ""}`}>{entry.message}</div>
                    )}
                  </div>
                  <span className="list-meta">{formatDateTime(entry.created_at)}</span>
                </li>
              ))}
            </ul>
          )}

          {pages > 1 && (
            <nav className="pager" aria-label="Seiten">
              {page > 1 ? (
                <Link href={pageLink(page - 1)} className="btn btn-ghost btn-sm">
                  Neuere
                </Link>
              ) : (
                <span />
              )}
              <span className="muted small">
                Seite {page} von {pages}
              </span>
              {page < pages ? (
                <Link href={pageLink(page + 1)} className="btn btn-ghost btn-sm">
                  Ältere
                </Link>
              ) : (
                <span />
              )}
            </nav>
          )}
        </Card>

        <Card title="Rollback" subtitle="Ersetzte Versionen, die noch auf dem Server liegen" flush>
          {backups.length === 0 ? (
            <Empty icon={<Undo2 size={20} />} title="Noch keine Backups">
              Beim nächsten Austausch wird die alte Version gesichert.
            </Empty>
          ) : (
            <ul className="list">
              {backups.map((backup) => {
                const server = serverNames.get(backup.server_id) ?? "Unbekannter Server";
                const version = backup.version ?? "unbekannte Version";
                return (
                  <li key={backup.id} className="list-row">
                    <div className="list-main">
                      <div className="list-title">{backup.plugin_name}</div>
                      <div className="list-sub">
                        {version} · {server} · {formatDateTime(backup.created_at)}
                      </div>
                    </div>
                    <ActionButton
                      action={rollbackBackup.bind(null, backup.id)}
                      variant="secondary"
                      pendingLabel="Setze zurück..."
                      confirm={`${backup.plugin_name} auf ${server} auf ${version} zurücksetzen?`}
                    >
                      <Undo2 size={13} /> Zurücksetzen
                    </ActionButton>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
