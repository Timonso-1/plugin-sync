import { Clock, Plus, RotateCw, Server, ShieldCheck } from "@/components/icons";
import Link from "next/link";
import { importServer } from "@/app/actions";
import { ActionButton } from "@/components/action-button";
import { DataTable } from "@/components/data-table";
import { RowMenu } from "@/components/row-menu";
import { ServerState } from "@/components/server-state";
import { StatCards } from "@/components/stat-cards";
import { Alert, Badge, Card, Empty, PageHeader } from "@/components/ui";
import { listAssignments, listServers, type ServerRow } from "@/lib/db";
import { listPelicanServers, type PelicanServer } from "@/lib/pelican";
import { requireUser } from "@/lib/session";
import { errorMessage } from "@/lib/util";
import { AddServerDialog } from "./server-dialogs";
import { serverMenu } from "./server-menu";

export const dynamic = "force-dynamic";
export const metadata = { title: "Server" };

export default async function ServersPage() {
  const { ability } = await requireUser();
  const [allServers, assignments] = await Promise.all([listServers(), listAssignments()]);
  const servers = ability.filter("view", allServers);
  const manage = ability.can("manageServers");

  let available: PelicanServer[] = [];
  let remoteError: string | null = null;
  if (manage) {
    try {
      const known = new Set(allServers.map((server) => server.pelican_id));
      available = (await listPelicanServers()).filter((server) => !known.has(server.identifier));
    } catch (error) {
      remoteError = errorMessage(error);
    }
  }

  return (
    <div className="page">
      <PageHeader title="Server" subtitle="Zielserver aus deinem Pelican-Panel" aside={manage && <AddServerDialog />} />
      {remoteError && <Alert tone="danger">Pelican nicht erreichbar: {remoteError}</Alert>}

      <StatCards
        cards={[
          { label: "Server", value: servers.length, icon: <Server size={18} />, tone: "accent" },
          {
            label: "Testserver zuerst",
            value: servers.filter((server) => server.canary).length,
            icon: <ShieldCheck size={18} />,
            tone: "info",
          },
          {
            label: "Mit Startprüfung",
            value: servers.filter((server) => server.start_check).length,
            icon: <RotateCw size={18} />,
            tone: "success",
          },
          {
            label: "Mit Wartungsfenster",
            value: servers.filter((server) => server.window_start).length,
            icon: <Clock size={18} />,
          },
        ]}
      />

      {available.length > 0 && (
        <Card title="Aus Pelican übernehmen" subtitle="Dein API-Key sieht diese Server, sie sind hier aber noch nicht angelegt" flush>
          <ul className="list">
            {available.map((server) => (
              <li key={server.identifier} className="list-row">
                <div className="list-main">
                  <div className="list-title">{server.name}</div>
                  <div className="list-sub mono">{server.identifier}</div>
                </div>
                <ActionButton action={importServer.bind(null, server.identifier)} variant="secondary">
                  <Plus size={14} /> Übernehmen
                </ActionButton>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card title="Angelegte Server" subtitle="Klick auf einen Server zeigt Plugins, Backups und Verlauf" flush>
        <DataTable
          searchLabel="Server suchen"
          columns={[
            { key: "name", label: "Server", sortable: true },
            { key: "state", label: "Status" },
            { key: "plugins", label: "Plugins", sortable: true, wide: true },
            { key: "updates", label: "Automatische Updates", wide: true },
            { key: "menu", label: "", align: "end" },
          ]}
          rows={servers.map((server) => {
            const plugins = assignments.filter((entry) => entry.server_id === server.id).length;
            const menu = serverMenu(server, ability);
            return {
              id: server.id,
              href: `/servers/${server.id}`,
              text: `${server.name} ${server.pelican_id}`,
              sort: { name: server.name, plugins },
              cells: {
                name: (
                  <div className="cell-main">
                    <Link href={`/servers/${server.id}`}>{server.name}</Link>
                    <span className="mono">{server.pelican_id}</span>
                  </div>
                ),
                state: <ServerState pelicanId={server.pelican_id} />,
                plugins,
                updates: <UpdateRules server={server} />,
                menu: menu && <RowMenu label={`Aktionen für ${server.name}`}>{menu}</RowMenu>,
              },
            };
          })}
          empty={
            <Empty icon={<Server size={20} />} title="Noch keine Server">
              {manage ? "Übernimm sie aus Pelican oder leg sie von Hand an." : "Dir ist noch kein Server freigegeben."}
            </Empty>
          }
        />
      </Card>
    </div>
  );
}

function UpdateRules({ server }: { server: ServerRow }) {
  return (
    <span className="badges">
      {Boolean(server.canary) && <Badge tone="info">Testserver zuerst</Badge>}
      {server.window_start && (
        <Badge>
          {server.window_start} bis {server.window_end}
        </Badge>
      )}
      {Boolean(server.only_empty) && <Badge>Nur ohne Spieler</Badge>}
      {!server.auto_restart && <Badge tone="warning">Kein Neustart</Badge>}
      {!server.canary && !server.window_start && !server.only_empty && Boolean(server.auto_restart) && (
        <span className="muted">Jederzeit</span>
      )}
    </span>
  );
}
