import { BackupTable } from "@/components/backup-table";
import { DeploymentTable } from "@/components/deployment-table";
import { Pager } from "@/components/pager";
import { Card, PageHeader } from "@/components/ui";
import { countDeployments, listBackups, listDeployments, listServers, type DeploymentFilter } from "@/lib/db";
import { scopeFor } from "@/lib/scope";
import { requireUser } from "@/lib/session";

export const dynamic = "force-dynamic";
export const metadata = { title: "Verlauf" };

const PAGE_SIZE = 20;

type Search = Promise<Record<string, string | string[] | undefined>>;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
const isStatus = (value: string): value is "success" | "skipped" | "error" =>
  ["success", "skipped", "error"].includes(value);

function positive(value: string): number | undefined {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : undefined;
}

export default async function DeploymentsPage({ searchParams }: { searchParams: Search }) {
  const { ability } = await requireUser();
  const params = await searchParams;
  const status = first(params.status);
  const servers = ability.filter("view", await listServers());
  const filter: DeploymentFilter = {
    scope: scopeFor(ability, servers),
    serverId: positive(first(params.server)),
    status: isStatus(status) ? status : undefined,
    search: first(params.q).trim().slice(0, 100) || undefined,
  };

  const [allBackups, total] = await Promise.all([listBackups(), countDeployments(filter)]);
  const backups = allBackups.filter((backup) => ability.canOn("view", backup.server_id));
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(positive(first(params.page)) ?? 1, pages);
  const deployments = await listDeployments(filter, PAGE_SIZE, (page - 1) * PAGE_SIZE);

  const pageLink = (target: number) => {
    const query = new URLSearchParams();
    if (filter.serverId) query.set("server", String(filter.serverId));
    if (filter.status) query.set("status", filter.status);
    if (filter.search) query.set("q", filter.search);
    if (target > 1) query.set("page", String(target));
    return `/deployments?${query}`;
  };

  return (
    <div className="page">
      <PageHeader title="Verlauf" subtitle="Alle Aktionen und gesicherte alte Versionen" />

      <div className="grid-main">
        <Card title="Aktionen" subtitle={`${total} Einträge`} flush>
          <form className="toolbar filter" action="/deployments">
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

          <DeploymentTable entries={deployments} />

          <Pager page={page} pages={pages} href={pageLink} />
        </Card>

        <Card title="Rollback" subtitle="Ersetzte Versionen, die noch auf dem Server liegen" flush>
          <BackupTable backups={backups} servers={servers} ability={ability} showServer />
        </Card>
      </div>
    </div>
  );
}
