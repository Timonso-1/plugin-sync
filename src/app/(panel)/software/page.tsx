import { RefreshCw, Server } from "@/components/icons";
import Link from "next/link";
import { checkSoftwareNow } from "@/app/module-actions";
import { ActionButton } from "@/components/action-button";
import { AutoRefresh } from "@/components/auto-refresh";
import { DataTable } from "@/components/data-table";
import { SectionTabs } from "@/components/section-tabs";
import { Alert, Badge, Card, Empty, PageHeader } from "@/components/ui";
import { listServers } from "@/lib/db";
import { hasActiveJobs } from "@/lib/jobs";
import { requireUser } from "@/lib/session";
import { formatRelative } from "@/lib/util";
import { getModuleConfig } from "@/modules/config";
import { PROJECTS, versionsForDisplay, type Project } from "@/modules/server-updater/papermc";
import { planSoftware, type SoftwareDecision } from "@/modules/server-updater/plan";
import { listSoftware, type SoftwareRow } from "@/modules/server-updater/store";
import SoftwareForm from "./software-form";
import UpdateForm from "./update-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Paper und Velocity" };

const DECISIONS: Record<SoftwareDecision, string | null> = {
  current: null,
  update: "Update folgt beim nächsten Check",
  unknown: "Installierter Build unbekannt",
  manual: "Auto-Update ist aus",
  "no-canary": "Kein Testserver mit Auto-Update für diese Version",
  stage: "Wartet auf den Testserver",
  skipped: "Dieser Build wurde hier zurückgesetzt",
  blocked: "Angehalten, der Testserver wurde zurückgesetzt",
  window: "Wartet auf die erlaubte Uhrzeit",
};

export default async function SoftwarePage() {
  const { ability } = await requireUser();
  const [config, allServers, rows, active] = await Promise.all([
    getModuleConfig("server-updater"),
    listServers(),
    listSoftware(),
    hasActiveJobs(),
  ]);
  const servers = ability.filter("view", allServers);
  const used = PROJECTS.filter((project) => rows.some((row) => row.project === project));
  const versions = new Map<Project, string[]>(
    await Promise.all(used.map(async (project) => [project, await versionsForDisplay(project)] as const)),
  );

  return (
    <div className="page">
      <AutoRefresh active={active} />
      <PageHeader
        title="Server"
        subtitle="Hält Paper und Velocity selbst aktuell, getrennt von den Plugins"
        aside={
          config.enabled &&
          ability.canOn("software", "*") && (
            <ActionButton action={checkSoftwareNow} variant="secondary" size="md">
              <RefreshCw size={15} /> Jetzt prüfen
            </ActionButton>
          )
        }
      />
      <SectionTabs />
      <div className="stack">
        {!config.enabled && (
          <Alert tone="info">
            Der Server-Updater ist ausgeschaltet, es wird nichts aktualisiert. <Link href="/settings">Einstellungen</Link>
          </Alert>
        )}
        <Card
          title="Installierte Versionen"
          subtitle="Von selbst kommen nur neue Builds derselben Minecraft-Version. Auf eine andere Version wechselst du immer von Hand."
          flush
        >
          <DataTable
            columns={[
              { key: "server", label: "Server", sortable: true },
              { key: "version", label: "Installiert" },
              // Ohne eingerichteten Server blieben diese Spalten leer
              ...(servers.some((server) => rows.some((row) => row.server_id === server.id))
                ? [
                    { key: "state", label: "Stand", wide: true },
                    { key: "update", label: "Aktualisieren" },
                  ]
                : []),
              { key: "setup", label: "", align: "end" as const },
            ]}
            rows={servers.map((server) => {
              const row = rows.find((entry) => entry.server_id === server.id);
              const allowed = ability.canOn("software", server.id);
              return {
                id: server.id,
                sort: { server: server.name },
                cells: {
                  server: (
                    <div className="cell-main">
                      <Link href={`/servers/${server.id}`}>{server.name}</Link>
                      {Boolean(server.canary) && <span>Testserver, bekommt Updates zuerst</span>}
                    </div>
                  ),
                  version: row ? (
                    <div className="cell-main">
                      <strong>{`${row.project === "paper" ? "Paper" : "Velocity"} ${row.version ?? "unbekannt"}`}</strong>
                      {row.build && <span>Build {row.build}</span>}
                    </div>
                  ) : (
                    <span className="faint">Noch nicht eingerichtet</span>
                  ),
                  state: row && <SoftwareState row={row} decision={planSoftware(row, rows, allServers)} />,
                  update: row && !row.pending && allowed && config.enabled && (
                    <UpdateForm
                      key={row.version}
                      serverId={server.id}
                      serverName={server.name}
                      current={row.version}
                      versions={versions.get(row.project) ?? []}
                    />
                  ),
                  setup: allowed && (
                    <SoftwareForm
                      serverId={server.id}
                      serverName={server.name}
                      project={row?.project ?? ""}
                      jarName={row?.jar_name ?? "server.jar"}
                      autoUpdate={Boolean(row?.auto_update)}
                    />
                  ),
                },
              };
            })}
            empty={
              <Empty icon={<Server size={20} />} title="Keine Server">
                <Link href="/servers">Zu den Servern</Link>
              </Empty>
            }
          />
        </Card>
      </div>
    </div>
  );
}

function SoftwareState({ row, decision }: { row: SoftwareRow; decision: SoftwareDecision }) {
  return (
    <div className="cell-main">
      <span className="badges">
        {row.pending ? (
          <Badge tone="warning">Update läuft</Badge>
        ) : decision === "current" && row.latest_build ? (
          <Badge tone="success">Aktuell</Badge>
        ) : (
          row.latest_build && row.latest_build !== row.build && <Badge tone="info">{`Build ${row.latest_build} verfügbar`}</Badge>
        )}
      </span>
      <span>
        {DECISIONS[decision] && `${DECISIONS[decision]} · `}geprüft {formatRelative(row.checked_at)}
      </span>
      {row.last_error && <span className="text-danger">{row.last_error}</span>}
    </div>
  );
}
