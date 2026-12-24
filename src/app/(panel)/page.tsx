import { ActivityChart } from "@/components/activity-chart";
import { DeploymentTable } from "@/components/deployment-table";
import { CircleCheck, RefreshCw, Server, TriangleAlert, Upload } from "@/components/icons";
import { ServerState } from "@/components/server-state";
import { StatCards } from "@/components/stat-cards";
import Link from "next/link";
import { Card, Empty, PageHeader } from "@/components/ui";
import { dailyActivity, dashboardStats, listAssignments, listDeployments, listPlugins, listServers } from "@/lib/db";
import { scopeFor, visiblePlugins } from "@/lib/scope";
import { requireUser } from "@/lib/session";
import { formatRelative } from "@/lib/util";
import { FirstSteps, TodoCard } from "./dashboard-parts";

export const dynamic = "force-dynamic";
export const metadata = { title: "Dashboard" };

export default async function DashboardPage() {
  const { ability, name } = await requireUser();
  const [allServers, allPlugins, allAssignments] = await Promise.all([listServers(), listPlugins(), listAssignments()]);
  const servers = ability.filter("view", allServers);
  const plugins = visiblePlugins(ability, allPlugins, allAssignments);
  const assignments = allAssignments.filter((entry) => ability.canOn("view", entry.server_id));
  const scope = scopeFor(ability, servers);
  const [stats, activity, recent] = await Promise.all([
    dashboardStats(scope),
    dailyActivity(scope, 30),
    listDeployments({ scope }, 8),
  ]);

  return (
    <div className="page">
      <PageHeader
        title={`Hallo ${name.split(" ")[0]}`}
        subtitle="Was gerade auf deinen Servern läuft"
        aside={
          ability.canSomewhere("deploy") && (
            <Link href="/deploy" className="btn btn-primary">
              <Upload size={15} /> Plugin hochladen
            </Link>
          )
        }
      />

      <FirstSteps ability={ability} hasServers={allServers.length > 0} hasPlugins={allPlugins.length > 0} />

      <StatCards
        cards={[
          { label: "Server", value: stats.servers, icon: <Server size={18} />, tone: "accent", href: "/servers" },
          {
            label: "Updates offen",
            hint: stats.lastCheck ? `geprüft ${formatRelative(stats.lastCheck)}` : undefined,
            value: stats.updatesAvailable,
            icon: <RefreshCw size={18} />,
            tone: stats.updatesAvailable > 0 ? "warning" : "neutral",
            href: "/plugins",
          },
          {
            label: "Heute installiert",
            value: stats.deploysToday,
            icon: <CircleCheck size={18} />,
            tone: "success",
            href: "/deployments",
          },
          {
            label: "Fehler in 24 Stunden",
            value: stats.errors24h,
            icon: <TriangleAlert size={18} />,
            tone: stats.errors24h > 0 ? "danger" : "neutral",
            href: "/deployments?status=error",
          },
        ]}
      />

      <div className="grid-half">
        <TodoCard plugins={plugins} assignments={assignments} />

        <Card title="Server" subtitle="Was gerade läuft" flush>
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

      <ActivityChart data={activity} />

      <Card
        title="Zuletzt passiert"
        action={
          <Link href="/deployments" className="btn btn-ghost btn-sm">
            Alle ansehen
          </Link>
        }
        flush
      >
        <DeploymentTable entries={recent} />
      </Card>
    </div>
  );
}
