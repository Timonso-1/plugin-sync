import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { BackupTable } from "@/components/backup-table";
import { DeploymentTable } from "@/components/deployment-table";
import { LoaderCircle, Upload } from "@/components/icons";
import { RowMenu } from "@/components/row-menu";
import { Badge, Card, Empty, PageHeader } from "@/components/ui";
import { dailyActivity, getServer, listAssignments, listBackups, listDeployments, listPlugins, type ServerRow } from "@/lib/db";
import { readInstalled } from "@/lib/inventory";
import { inspectPlugins, type PluginInfo } from "@/lib/plugin-health";
import { findLoadErrors, readLatestLog } from "@/lib/server-log";
import { loadOverview, type ServerOverview } from "@/lib/server-overview";
import { requireUser } from "@/lib/session";
import { errorMessage } from "@/lib/util";
import { RestartServer, serverMenu } from "../server-menu";
import ConfigsTab from "./configs-tab";
import Console from "./console";
import DetailsTab from "./details-tab";
import OverviewTab from "./overview-tab";
import PluginsTab from "./plugins-tab";
import { describeState } from "../state";

export const dynamic = "force-dynamic";
export const metadata = { title: "Server" };

/** Für die Anzeige von Ladefehlern lohnt es sich nicht, riesige Logs zu laden. */
const MAX_LOG_BYTES = 5 * 1024 * 1024;

const TABS = { overview: "Übersicht", plugins: "Plugins", configs: "Configs", console: "Konsole", history: "Verlauf", backups: "Alte Versionen", details: "Details und Regeln" } as const;
type Tab = keyof typeof TABS;
const single = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
const isTab = (value: unknown): value is Tab => typeof value === "string" && Object.hasOwn(TABS, value);

export default async function ServerPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<"tab" | "folder" | "file", string | string[] | undefined>>;
}) {
  const { ability } = await requireUser();
  const id = Number((await params).id);
  // Ohne Recht dieselbe Antwort wie bei einem Server, den es nicht gibt
  const server = ability.canOn("view", id) ? await getServer(id) : null;
  if (!server || server.kind !== "managed") notFound();

  const { tab: wanted, folder, file } = await searchParams;
  // Diese beiden Bereiche brauchen ein eigenes Recht
  const hidden = (["configs", "console"] as const).filter((entry) => !ability.canOn(entry, server.id));
  const tabs = Object.entries(TABS).filter(([key]) => !hidden.some((entry) => entry === key));
  const tab: Tab = isTab(wanted) && tabs.some(([key]) => key === wanted) ? wanted : "overview";
  // Läuft los, ohne die Seite aufzuhalten. Kopf und Tab teilen sich dieselbe Abfrage.
  const overview = loadOverview(server);
  const menu = serverMenu(server, ability);

  return (
    <div className="page">
      <PageHeader
        title={server.name}
        subtitle={
          <Suspense fallback="Frage Pelican...">
            <Summary overview={overview} short={tab === "overview"} />
          </Suspense>
        }
        aside={
          <>
            {ability.canOn("deploy", server.id) && (
              <Link href={`/deploy?server=${server.id}`} className="btn btn-primary">
                <Upload size={15} /> Plugin hochladen
              </Link>
            )}
            <RestartServer server={server} ability={ability} variant="secondary" />
            {menu && <RowMenu label={`Aktionen für ${server.name}`}>{menu}</RowMenu>}
          </>
        }
      />

      <nav className="tabs" aria-label="Bereiche">
        {tabs.map(([key, label]) => (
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
          activity={await dailyActivity([server.id], 30)}
        />
      )}
      {tab === "plugins" && (
        <Suspense fallback={<Loading title="Lese Plugin-Ordner" />}>
          <PluginsTab server={server} plugins={loadPlugins(server)} ability={ability} />
        </Suspense>
      )}
      {tab === "configs" && (
        <Suspense fallback={<Loading title="Lese Configs" />}>
          <ConfigsTab server={server} ability={ability} folder={single(folder)} file={single(file)} />
        </Suspense>
      )}
      {tab === "console" && <Console serverId={server.id} />}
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
        <Card title="Alte Versionen" subtitle="Macht ein Update Ärger, holst du hier die vorherige Version zurück" flush>
          <BackupTable backups={await listBackups(server.id)} servers={[server]} ability={ability} />
        </Card>
      )}
      {tab === "details" && (
        <Suspense fallback={<Loading title="Frage Pelican" />}>
          <DetailsTab server={server} overview={overview} ability={ability} />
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

/** In der Übersicht stehen Status und Version schon in den Kacheln. */
async function Summary({ overview, short }: { overview: Promise<ServerOverview>; short: boolean }) {
  const { status, software, details } = await overview;
  const state = describeState(status);
  return (
    <span className="summary">
      {!short && <Badge tone={state.tone}>{state.label}</Badge>}
      {!short && software && <span>{software.label}</span>}
      {details?.address ? (
        <span className="mono">{`${details.address.host}:${details.address.port}`}</span>
      ) : (
        short && <span>Keine Adresse bekannt</span>
      )}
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
