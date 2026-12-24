import { Suspense } from "react";
import { importServer } from "@/app/actions";
import { ActionButton } from "@/components/action-button";
import { Plus, Power, RefreshCw, Server, TriangleAlert, Users } from "@/components/icons";
import { SectionTabs } from "@/components/section-tabs";
import { StatCards } from "@/components/stat-cards";
import { Alert, Card, Empty, PageHeader } from "@/components/ui";
import { dashboardStats, listAssignments, listPlugins, listServers } from "@/lib/db";
import { listPelicanServers, type PelicanServer } from "@/lib/pelican";
import { loadOverview, type ServerOverview } from "@/lib/server-overview";
import { requireUser } from "@/lib/session";
import { errorMessage } from "@/lib/util";
import { ServerCard } from "./server-card";
import { AddServerDialog } from "./server-dialogs";
import { serverMenu } from "./server-menu";

export const dynamic = "force-dynamic";
export const metadata = { title: "Server" };

export default async function ServersPage() {
  const { ability } = await requireUser();
  const [allServers, assignments, plugins] = await Promise.all([listServers(), listAssignments(), listPlugins()]);
  const servers = ability.filter("view", allServers);
  const manage = ability.can("manageServers");
  // Jede Karte wartet nur auf ihren eigenen Server
  const overviews = new Map(servers.map((server) => [server.id, loadOverview(server)]));
  const { errors24h } = await dashboardStats(servers.map((server) => server.id));

  const latest = new Map(plugins.map((plugin) => [plugin.id, plugin.latest_version]));
  const assignedTo = (serverId: number) => assignments.filter((entry) => entry.server_id === serverId);
  const updatesFor = (serverId: number) =>
    assignedTo(serverId).filter((entry) => {
      const version = latest.get(entry.plugin_id) ?? null;
      return version !== null && entry.installed_version !== version;
    }).length;
  const counts = { updates: servers.reduce((sum, server) => sum + updatesFor(server.id), 0), errors: errors24h };

  return (
    <div className="page">
      <PageHeader title="Server" subtitle="Deine Minecraft-Server aus Pelican" aside={manage && <AddServerDialog />} />
      <SectionTabs />

      {servers.length === 0 ? (
        <Card>
          <Empty icon={<Server size={20} />} title="Noch keine Server">
            {manage ? "Übernimm sie aus Pelican oder leg sie von Hand an." : "Dir ist noch kein Server freigegeben."}
          </Empty>
        </Card>
      ) : (
        <>
          <Suspense fallback={<Stats total={servers.length} {...counts} />}>
            <LoadedStats overviews={[...overviews.values()]} {...counts} />
          </Suspense>
          <div className="server-grid">
            {servers.map((server) => (
              <ServerCard
                key={server.id}
                server={server}
                overview={overviews.get(server.id)!}
                plugins={assignedTo(server.id).length}
                updates={updatesFor(server.id)}
                menu={serverMenu(server, ability)}
              />
            ))}
          </div>
        </>
      )}

      {manage && (
        <Suspense>
          <Available known={allServers.map((server) => server.pelican_id)} />
        </Suspense>
      )}
    </div>
  );
}

interface Counts {
  updates: number;
  errors: number;
}

function Stats({ total, running, players, updates, errors }: Counts & { total: number; running?: number; players?: number | string }) {
  return (
    <StatCards
      cards={[
        {
          label: "Server laufen",
          value: running === undefined ? "..." : `${running} / ${total}`,
          icon: <Power size={18} />,
          tone: running === undefined ? "neutral" : running === total ? "success" : "warning",
        },
        { label: "Spieler online", value: players ?? "...", icon: <Users size={18} />, tone: "info" },
        { label: "Updates offen", value: updates, icon: <RefreshCw size={18} />, tone: updates > 0 ? "warning" : "neutral" },
        { label: "Fehler in 24 Stunden", value: errors, icon: <TriangleAlert size={18} />, tone: errors > 0 ? "danger" : "neutral" },
      ]}
    />
  );
}

async function LoadedStats({ overviews, ...counts }: Counts & { overviews: Promise<ServerOverview>[] }) {
  const loaded = await Promise.all(overviews);
  const running = loaded.filter(({ status }) => status?.state === "running");
  const answers = running.flatMap(({ ping }) => (ping ? [ping.online] : []));
  // Antwortet kein laufender Server, wäre 0 eine falsche Aussage
  const unknown = running.length > 0 && answers.length === 0;
  return (
    <Stats
      total={loaded.length}
      running={running.length}
      players={unknown ? "Unbekannt" : answers.reduce((sum, online) => sum + online, 0)}
      {...counts}
    />
  );
}

/** Server, die der API-Key sieht, die hier aber noch fehlen. */
async function Available({ known }: { known: string[] }) {
  let available: PelicanServer[];
  try {
    available = (await listPelicanServers()).filter((server) => !known.includes(server.identifier));
  } catch (error) {
    return <Alert tone="danger">Pelican nicht erreichbar: {errorMessage(error)}</Alert>;
  }
  if (!available.length) return null;
  return (
    <Card title="Noch nicht übernommen" subtitle="Diese Server gibt es in Pelican, aber noch nicht in PluginSync" flush>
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
  );
}
