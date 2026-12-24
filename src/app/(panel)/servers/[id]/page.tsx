import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { BackupTable } from "@/components/backup-table";
import { DeploymentTable } from "@/components/deployment-table";
import { Cpu, LoaderCircle, Power, Puzzle, Upload, Users } from "@/components/icons";
import { RowMenu } from "@/components/row-menu";
import { StatCards } from "@/components/stat-cards";
import { Alert, Badge, Card, Empty, PageHeader } from "@/components/ui";
import { getServer, listAssignments, listBackups, listDeployments, listPlugins, type ServerRow } from "@/lib/db";
import { readInstalled, type InstalledJar } from "@/lib/inventory";
import { findLoadErrors, readLatestLog } from "@/lib/server-log";
import { javaVersion, loadOverview, type ServerOverview } from "@/lib/server-overview";
import { requireUser } from "@/lib/session";
import { errorMessage } from "@/lib/util";
import { RestartServer, serverMenu } from "../server-menu";
import InstalledPlugins from "./installed-plugins";
import Usage from "./usage";

export const dynamic = "force-dynamic";
export const metadata = { title: "Server" };

/** Für die Anzeige von Ladefehlern lohnt es sich nicht, riesige Logs zu laden. */
const MAX_LOG_BYTES = 5 * 1024 * 1024;

const STATES: Record<string, { label: string; tone: "success" | "warning" | "neutral" }> = {
  running: { label: "Läuft", tone: "success" },
  starting: { label: "Startet", tone: "warning" },
  stopping: { label: "Stoppt", tone: "warning" },
  offline: { label: "Offline", tone: "neutral" },
};

export default async function ServerPage({ params }: { params: Promise<{ id: string }> }) {
  const { ability } = await requireUser();
  const id = Number((await params).id);
  // Ohne Recht dieselbe Antwort wie bei einem Server, den es nicht gibt
  const server = ability.canOn("view", id) ? await getServer(id) : null;
  if (!server || server.kind !== "managed") notFound();

  // Langsame Quellen laufen los, ohne die Seite aufzuhalten. Mehrere Karten teilen sich dieselbe Abfrage.
  const overview = loadOverview(server);
  const jars = readInstalled(server).catch((error) => errorMessage(error));
  const loadErrors = readLatestLog(server.pelican_id, MAX_LOG_BYTES).then(
    (log) => (log ? findLoadErrors(log) : []),
    () => [],
  );

  const [plugins, assignments, backups, history] = await Promise.all([
    listPlugins(),
    listAssignments(),
    listBackups(server.id),
    listDeployments({ scope: [server.id] }, 10),
  ]);
  const monitored = assignments
    .filter((entry) => entry.server_id === server.id)
    .flatMap((entry) => {
      const plugin = plugins.find((candidate) => candidate.id === entry.plugin_id);
      return plugin ? [{ plugin, entry }] : [];
    });
  const menu = serverMenu(server, ability);

  return (
    <div className="page">
      <PageHeader
        title={server.name}
        subtitle={
          <Suspense fallback="Frage Pelican...">
            <Subtitle overview={overview} />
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

      <Suspense fallback={<Stats />}>
        <LoadedStats overview={overview} jars={jars} />
      </Suspense>

      <div className="grid-main">
        <div className="stack">
          <Suspense
            fallback={
              <Card title="Installierte Plugins" flush>
                <Empty icon={<LoaderCircle size={20} className="spin" />} title="Lese Plugin-Ordner">
                  Beim ersten Mal wird jede JAR einmal geladen, danach nur noch geänderte.
                </Empty>
              </Card>
            }
          >
            <InstalledPlugins server={server} monitored={monitored} ability={ability} jars={jars} loadErrors={loadErrors} />
          </Suspense>
          <Card
            title="Verlauf"
            subtitle="Die letzten 10 Aktionen"
            action={
              <Link href={`/deployments?server=${server.id}`} className="btn btn-ghost btn-sm">
                Alle ansehen
              </Link>
            }
            flush
          >
            <DeploymentTable entries={history} hide="server" />
          </Card>
        </div>

        <div className="stack">
          <Suspense>
            <LoadedUsage serverId={server.id} overview={overview} />
          </Suspense>
          <Card title="Details">
            <Suspense fallback={<Facts server={server} />}>
              <LoadedFacts server={server} overview={overview} />
            </Suspense>
          </Card>
          <Card title="Backups" subtitle="Ersetzte Versionen, die noch auf dem Server liegen" flush>
            <BackupTable backups={backups} servers={[server]} ability={ability} />
          </Card>
        </div>
      </div>
    </div>
  );
}

type Overview = Promise<ServerOverview>;

async function Subtitle({ overview }: { overview: Overview }) {
  const { details, software } = await overview;
  const parts = [software?.label, details?.address && `${details.address.host}:${details.address.port}`].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Pelican liefert gerade keine Angaben";
}

function Stats({ overview, jars }: { overview?: ServerOverview; jars?: InstalledJar[] | string }) {
  const state = overview?.status && (STATES[overview.status.state] ?? { label: overview.status.state, tone: "neutral" as const });
  const unknown = overview ? "Unbekannt" : "...";
  const players = overview?.ping;
  return (
    <StatCards
      cards={[
        {
          label: "Status",
          value: state?.label ?? (overview ? "Nicht erreichbar" : "..."),
          icon: <Power size={18} />,
          tone: state?.tone ?? (overview ? "danger" : "neutral"),
        },
        {
          label: overview?.software?.build ? `Version · Build ${overview.software.build}` : "Version",
          value: overview?.software?.label ?? unknown,
          icon: <Cpu size={18} />,
          tone: "accent",
        },
        {
          label: "Spieler online",
          value: players ? `${players.online}${players.max === null ? "" : ` / ${players.max}`}` : overview?.status?.state === "offline" ? "0" : unknown,
          icon: <Users size={18} />,
          tone: "info",
        },
        {
          label: "Installierte Plugins",
          value: Array.isArray(jars) ? jars.length : jars ? "Unbekannt" : "...",
          icon: <Puzzle size={18} />,
          tone: "warning",
        },
      ]}
    />
  );
}

async function LoadedStats({ overview, jars }: { overview: Overview; jars: Promise<InstalledJar[] | string> }) {
  const loaded = await overview;
  return (
    <Suspense fallback={<Stats overview={loaded} />}>
      <StatsWithJars overview={loaded} jars={jars} />
    </Suspense>
  );
}

async function StatsWithJars({ overview, jars }: { overview: ServerOverview; jars: Promise<InstalledJar[] | string> }) {
  return <Stats overview={overview} jars={await jars} />;
}

async function LoadedUsage({ serverId, overview }: { serverId: number; overview: Overview }) {
  const { status, details } = await overview;
  if (!status) return <Alert tone="danger">Pelican liefert gerade keine Auslastung für diesen Server.</Alert>;
  return <Usage serverId={serverId} initial={status} limits={details?.limits ?? null} />;
}

async function LoadedFacts({ server, overview }: { server: ServerRow; overview: Overview }) {
  return <Facts server={server} overview={await overview} />;
}

function Facts({ server, overview }: { server: ServerRow; overview?: ServerOverview }) {
  const { details, ping, status } = overview ?? {};
  const rows: [label: string, value: ReactNode][] = [
    ["Adresse", details?.address && <span className="mono">{`${details.address.host}:${details.address.port}`}</span>],
    ["Node", details?.node],
    ["Java", javaVersion(details?.dockerImage ?? null)],
    [
      "Online",
      ping?.names.length ? ping.names.join(", ") : status?.state === "running" && !ping && "Server antwortet nicht auf die Spielerabfrage",
    ],
    ["Pelican-ID", <span key="id" className="mono">{server.pelican_id}</span>],
    ["Plugin-Ordner", <span key="dir" className="mono">{server.plugin_dir}</span>],
    ["Rolle", server.canary ? <Badge tone="info">Testserver zuerst</Badge> : "Bekommt Updates nach dem Testserver"],
    ["Auto-Updates", server.window_start ? `${server.window_start} bis ${server.window_end}` : "Jederzeit"],
    ["Mit Spielern", server.only_empty ? "Updates warten, bis niemand online ist" : "Updates laufen trotzdem"],
    ["Neustart", server.auto_restart ? "Automatisch nach Updates" : "Nur von Hand"],
    ["Startprüfung", server.start_check ? "An" : "Aus"],
  ];
  return (
    <dl className="facts">
      {rows
        .filter(([, value]) => value)
        .map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
    </dl>
  );
}
