import { ActivityChart } from "@/components/activity-chart";
import { DeploymentTable } from "@/components/deployment-table";
import { CircleCheck, Clock, Puzzle, RefreshCw, Server, TriangleAlert, Upload } from "@/components/icons";
import { ServerState } from "@/components/server-state";
import { StatCards } from "@/components/stat-cards";
import Link from "next/link";
import { Card, Empty, PageHeader } from "@/components/ui";
import {
  dailyActivity,
  dashboardStats,
  listAssignments,
  listDeployments,
  listServers,
  pluginsWithErrors,
} from "@/lib/db";
import { scopeFor, visiblePlugins } from "@/lib/scope";
import { requireUser } from "@/lib/session";
import { formatRelative } from "@/lib/util";

export const dynamic = "force-dynamic";
export const metadata = { title: "Dashboard" };

export default async function DashboardPage() {
  const { ability, name } = await requireUser();
  const servers = ability.filter("view", await listServers());
  const scope = scopeFor(ability, servers);

  const [stats, activity, recent, failing] = await Promise.all([
    dashboardStats(scope),
    dailyActivity(scope, 30),
    listDeployments({ scope }, 8),
    Promise.all([pluginsWithErrors(), listAssignments()]).then(([plugins, assignments]) =>
      visiblePlugins(ability, plugins, assignments),
    ),
  ]);

  return (
    <div className="page">
      <PageHeader
        title={`Hallo ${name.split(" ")[0]}`}
        subtitle="Was gerade auf deinen Servern läuft"
        aside={
          ability.canSomewhere("deploy") && (
            <Link href="/deploy" className="btn btn-primary">
              <Upload size={15} /> Plugins deployen
            </Link>
          )
        }
      />

      <StatCards
        cards={[
          { label: "Server", value: stats.servers, icon: <Server size={18} />, tone: "accent" },
          { label: "Plugins", value: stats.plugins, hint: `${stats.autoUpdate} mit Auto-Update`, icon: <Puzzle size={18} />, tone: "info" },
          {
            label: "Updates offen",
            value: stats.updatesAvailable,
            icon: <RefreshCw size={18} />,
            tone: stats.updatesAvailable > 0 ? "warning" : "neutral",
          },
          { label: "Deploys heute", value: stats.deploysToday, icon: <CircleCheck size={18} />, tone: "success" },
          {
            label: "Fehler in 24 Stunden",
            value: stats.errors24h,
            icon: <TriangleAlert size={18} />,
            tone: stats.errors24h > 0 ? "danger" : "neutral",
          },
          { label: "Letzter Update-Check", value: formatRelative(stats.lastCheck), icon: <Clock size={18} /> },
        ]}
      />

      <ActivityChart data={activity} />

      <div className="grid-main">
        <Card
          title="Letzte Aktionen"
          action={
            <Link href="/deployments" className="btn btn-ghost btn-sm">
              Alle ansehen
            </Link>
          }
          flush
        >
          <DeploymentTable entries={recent} />
        </Card>

        <div className="stack">
          <Card title="Probleme" subtitle="Plugins mit Fehler beim letzten Check" flush>
            {failing.length === 0 ? (
              <Empty icon={<CircleCheck size={20} />} title="Alles in Ordnung" />
            ) : (
              <ul className="list">
                {failing.map((plugin) => (
                  <li key={plugin.id} className="list-row">
                    <div className="list-main">
                      <Link href={`/plugins/${plugin.id}`} className="list-title">
                        {plugin.name ?? plugin.ref}
                      </Link>
                      <div className="list-sub text-danger">{plugin.last_error}</div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Server" flush>
            {servers.length === 0 ? (
              <Empty icon={<Server size={20} />} title="Keine Server">
                <Link href="/servers">Zu den Servern</Link>
              </Empty>
            ) : (
              <ul className="list">
                {servers.map((server) => (
                  <li key={server.id} className="list-row">
                    <Link href={`/servers/${server.id}`} className="list-title">
                      {server.name}
                    </Link>
                    <ServerState pelicanId={server.pelican_id} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
