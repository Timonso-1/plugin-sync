import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { BackupTable } from "@/components/backup-table";
import { DeploymentTable } from "@/components/deployment-table";
import { LoaderCircle, Upload } from "@/components/icons";
import { RowMenu } from "@/components/row-menu";
import { Badge, Card, Empty, PageHeader, type Tone } from "@/components/ui";
import { getServer, listAssignments, listBackups, listDeployments, listPlugins, type ServerRow } from "@/lib/db";
import { readInstalled } from "@/lib/inventory";
import { inspectPlugins, type PluginInfo } from "@/lib/plugin-health";
import { findLoadErrors, readLatestLog } from "@/lib/server-log";
import { loadOverview, type ServerOverview } from "@/lib/server-overview";
import { requireUser } from "@/lib/session";
import { errorMessage } from "@/lib/util";
import { RestartServer, serverMenu } from "../server-menu";
import DetailsTab from "./details-tab";
import OverviewTab from "./overview-tab";
import PluginsTab from "./plugins-tab";

export const dynamic = "force-dynamic";
export const metadata = { title: "Server" };

/** Für die Anzeige von Ladefehlern lohnt es sich nicht, riesige Logs zu laden. */
const MAX_LOG_BYTES = 5 * 1024 * 1024;

const TABS = { overview: "Übersicht", plugins: "Plugins", history: "Verlauf", backups: "Backups", details: "Details" } as const;
type Tab = keyof typeof TABS;
const isTab = (value: unknown): value is Tab => typeof value === "string" && Object.hasOwn(TABS, value);

const STATES: Record<string, { label: string; tone: Tone }> = {
  running: { label: "Läuft", tone: "success" },
  starting: { label: "Startet", tone: "warning" },
  stopping: { label: "Stoppt", tone: "warning" },
  offline: { label: "Offline", tone: "neutral" },
};

export default async function ServerPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const { ability } = await requireUser();
  const id = Number((await params).id);
  // Ohne Recht dieselbe Antwort wie bei einem Server, den es nicht gibt
  const server = ability.canOn("view", id) ? await getServer(id) : null;
  if (!server || server.kind !== "managed") notFound();

  const { tab: wanted } = await searchParams;
  const tab: Tab = isTab(wanted) ? wanted : "overview";
  // Läuft los, ohne die Seite aufzuhalten. Kopf und Tab teilen sich dieselbe Abfrage.
  const overview = loadOverview(server);
  const menu = serverMenu(server, ability);

  return (
    <div className="page">
      <PageHeader
        title={server.name}
        subtitle={
          <Suspense fallback="Frage Pelican...">
            <Summary overview={overview} />
          </Suspense>
        }
        aside={
          <>
            {ability.canOn("deploy", server.id) && (
              <Link href={`/deploy?server=${server.id}`} className="btn btn-primary">
                <Upload size={15} /> Deployen
              </Link>
            )}
            <RestartServer server={server} ability={ability} variant="secondary" />
            {menu && <RowMenu label={`Aktionen für ${server.name}`}>{menu}</RowMenu>}
          </>
        }
      />

      <nav className="tabs" aria-label="Bereiche">
        {Object.entries(TABS).map(([key, label]) => (
          <Link
            key={key}
            href={key === "overview" ? `/servers/${server.id}` : `/servers/${server.id}?tab=${key}`}
            scroll={false}
            aria-current={key === tab ? "page" : undefined}
          >
            {label}
          </Link>
        ))}
      </nav>

      {tab === "overview" && (
        <OverviewTab
          serverId={server.id}
          overview={overview}
          plugins={loadPlugins(server)}
          history={await listDeployments({ scope: [server.id] }, 5)}
        />
      )}
      {tab === "plugins" && (
        <Suspense fallback={<Loading title="Lese Plugin-Ordner" />}>
          <PluginsTab server={server} plugins={loadPlugins(server)} ability={ability} />
        </Suspense>
      )}
      {tab === "history" && (
        <Card
          title="Verlauf"
          subtitle="Die letzten 20 Aktionen"
          action={
            <Link href={`/deployments?server=${server.id}`} className="btn btn-ghost btn-sm">
              Alle ansehen
            </Link>
          }
          flush
        >
          <DeploymentTable entries={await listDeployments({ scope: [server.id] }, 20)} hide="server" />
        </Card>
      )}
      {tab === "backups" && (
        <Card title="Backups" subtitle="Ersetzte Versionen, die noch auf dem Server liegen" flush>
          <BackupTable backups={await listBackups(server.id)} servers={[server]} ability={ability} />
        </Card>
      )}
      {tab === "details" && (
        <Suspense fallback={<Loading title="Frage Pelican" />}>
          <DetailsTab server={server} overview={overview} />
        </Suspense>
      )}
    </div>
  );
}

/** Gibt statt der Liste die Fehlermeldung zurück, wenn der Plugin-Ordner nicht lesbar ist. */
async function loadPlugins(server: ServerRow): Promise<PluginInfo[] | string> {
  try {
    const [jars, log, plugins, assignments] = await Promise.all([
      readInstalled(server),
      readLatestLog(server.pelican_id, MAX_LOG_BYTES).catch(() => null),
      listPlugins(),
      listAssignments(),
    ]);
    const monitored = assignments
      .filter((entry) => entry.server_id === server.id)
      .flatMap((entry) => {
        const plugin = plugins.find((candidate) => candidate.id === entry.plugin_id);
        return plugin ? [{ plugin, entry }] : [];
      });
    return inspectPlugins(jars, monitored, log ? findLoadErrors(log) : []);
  } catch (error) {
    return errorMessage(error);
  }
}

async function Summary({ overview }: { overview: Promise<ServerOverview> }) {
  const { status, software, ping } = await overview;
  if (!status) return <Badge tone="danger">Pelican nicht erreichbar</Badge>;
  const state = STATES[status.state] ?? { label: status.state, tone: "neutral" as const };
  return (
    <span className="summary">
      <Badge tone={state.tone}>{state.label}</Badge>
      {software && <span>{software.label}</span>}
      {ping && <span>{ping.max === null ? `${ping.online} Spieler` : `${ping.online} von ${ping.max} Spielern`}</span>}
    </span>
  );
}

function Loading({ title }: { title: string }) {
  return (
    <Card>
      <Empty icon={<LoaderCircle size={20} className="spin" />} title={title} />
    </Card>
  );
}
