import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/auto-refresh";
import { DataTable } from "@/components/data-table";
import { DeploymentTable } from "@/components/deployment-table";
import { Clock, FileText, Puzzle, RefreshCw, Server } from "@/components/icons";
import { RowMenu } from "@/components/row-menu";
import { StatCards } from "@/components/stat-cards";
import { Alert, Badge, Card, Empty, PageHeader, type Tone } from "@/components/ui";
import { listAssignments, listDeployments, listPlugins, listServers, type AssignmentRow, type PluginRow } from "@/lib/db";
import { hasActiveJobs } from "@/lib/jobs";
import { planRollout, type Decision } from "@/lib/rollout";
import { scopeFor, visiblePlugins } from "@/lib/scope";
import { requireUser } from "@/lib/session";
import { formatRelative } from "@/lib/util";
import { PluginStatus, SOURCES } from "../plugin-badges";
import { pluginMenu, UpdateNow } from "../plugin-menu";

export const dynamic = "force-dynamic";
export const metadata = { title: "Plugin" };

const WAITING: Record<Exclude<Decision, "deploy">, { tone: Tone; label: string }> = {
  stage: { tone: "neutral", label: "Wartet auf den Testserver" },
  blocked: { tone: "warning", label: "Angehalten, Testserver wurde zurückgesetzt" },
  window: { tone: "neutral", label: "Wartet auf das Wartungsfenster" },
};

export default async function PluginPage({ params }: { params: Promise<{ id: string }> }) {
  const { ability } = await requireUser();
  const id = Number((await params).id);
  const [plugins, allServers, allAssignments, active] = await Promise.all([
    listPlugins(),
    listServers(),
    listAssignments(),
    hasActiveJobs(),
  ]);
  const plugin = visiblePlugins(ability, plugins, allAssignments).find((entry) => entry.id === id);
  if (!plugin) notFound();

  const assignments = allAssignments.filter((entry) => entry.plugin_id === id);
  const servers = ability.filter("view", allServers);
  const byServer = new Map(assignments.map((entry) => [entry.server_id, entry]));
  const assigned = servers.filter((server) => byServer.has(server.id));
  const plan = plugin.latest_version
    ? planRollout(plugin, assignments, allServers, plugin.latest_version)
    : new Map<number, Decision>();
  const history = plugin.name
    ? await listDeployments({ scope: scopeFor(ability, servers), plugin: plugin.name }, 20)
    : [];

  const name = plugin.name ?? plugin.ref;
  const item = { plugin, assignments, servers: allServers, ability };
  const menu = pluginMenu(item);

  return (
    <div className="page">
      <AutoRefresh active={active} />
      <PageHeader
        title={name}
        subtitle={
          <>
            {SOURCES[plugin.source]} · <span className="mono">{plugin.ref}</span>
            {plugin.loaders && ` · ${plugin.loaders}`}
            {plugin.game_version && ` · MC ${plugin.game_version}`}
            {!plugin.stable_only && " · inkl. Beta"}
          </>
        }
        aside={
          <>
            <UpdateNow item={item} variant="secondary" />
            {menu && <RowMenu label={`Aktionen für ${name}`}>{menu}</RowMenu>}
          </>
        }
      />

      {plugin.last_error && <Alert tone="danger">{plugin.last_error}</Alert>}

      <StatCards
        cards={[
          { label: "Neueste Version", value: plugin.latest_version ?? "unbekannt", icon: <Puzzle size={18} />, tone: "accent" },
          { label: "Server", value: assigned.length, icon: <Server size={18} />, tone: "info" },
          {
            label: "Auto-Update",
            value: plugin.auto_update ? "An" : "Aus",
            icon: <RefreshCw size={18} />,
            tone: plugin.auto_update ? "success" : "neutral",
          },
          { label: "Geprüft", value: formatRelative(plugin.last_checked), icon: <Clock size={18} /> },
        ]}
      />

      <div className="grid-main">
        <div className="stack">
          <Card
            title="Server"
            subtitle="Welche Version wo installiert ist"
            action={<PluginStatus plugin={plugin} assignments={assigned.map((server) => byServer.get(server.id)!)} />}
            flush
          >
            <DataTable
              columns={[
                { key: "server", label: "Server", sortable: true },
                { key: "version", label: "Version" },
                { key: "state", label: "Stand" },
              ]}
              rows={assigned.map((server) => {
                const entry = byServer.get(server.id)!;
                return {
                  id: server.id,
                  href: `/servers/${server.id}`,
                  sort: { server: server.name },
                  cells: {
                    server: server.name,
                    version: <span className="mono">{entry.installed_version ?? "noch nicht verteilt"}</span>,
                    state: <VersionState plugin={plugin} entry={entry} decision={plan.get(server.id) ?? "deploy"} />,
                  },
                };
              })}
              empty={
                <Empty icon={<Server size={20} />} title="Keinem Server zugewiesen">
                  Die Quelle wird nur geprüft, nichts wird verteilt.
                </Empty>
              }
            />
          </Card>

          <Card title="Verlauf" subtitle="Die letzten 20 Aktionen" flush>
            <DeploymentTable entries={history} hide="plugin" />
          </Card>
        </div>

        <Card
          title="Änderungen"
          subtitle={plugin.latest_version ? `In Version ${plugin.latest_version}` : undefined}
          action={
            plugin.latest_url && (
              <a href={plugin.latest_url} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm">
                Projektseite
              </a>
            )
          }
        >
          {plugin.latest_changelog ? (
            <pre className="changelog">{plugin.latest_changelog}</pre>
          ) : (
            <Empty icon={<FileText size={20} />} title="Keine Angaben zur Version" />
          )}
        </Card>
      </div>
    </div>
  );
}

function VersionState({ plugin, entry, decision }: { plugin: PluginRow; entry: AssignmentRow; decision: Decision }) {
  if (entry.skipped_version !== null && entry.skipped_version === plugin.latest_version) {
    return <Badge tone="warning">{`${entry.skipped_version} wird übersprungen`}</Badge>;
  }
  if (entry.installed_version !== null && entry.installed_version === plugin.latest_version) {
    return entry.verified_version === entry.installed_version ? (
      <Badge tone="success">Aktuell</Badge>
    ) : (
      <Badge tone="info">Aktuell, Start noch nicht geprüft</Badge>
    );
  }
  if (decision !== "deploy") return <Badge tone={WAITING[decision].tone}>{WAITING[decision].label}</Badge>;
  return plugin.latest_version ? <Badge tone="info">Update verfügbar</Badge> : <Badge>Noch nicht geprüft</Badge>;
}
