import { RefreshCw, Server } from "@/components/icons";
import Link from "next/link";
import { checkSoftwareNow } from "@/app/module-actions";
import { ActionButton } from "@/components/action-button";
import { AutoRefresh } from "@/components/auto-refresh";
import { Alert, Badge, Card, Empty, PageHeader } from "@/components/ui";
import { listServers } from "@/lib/db";
import { hasActiveJobs } from "@/lib/jobs";
import { requireUser } from "@/lib/session";
import { formatRelative } from "@/lib/util";
import { getModuleConfig } from "@/modules/config";
import { PROJECTS, versionsForDisplay, type Project } from "@/modules/server-updater/papermc";
import { planSoftware, type SoftwareDecision } from "@/modules/server-updater/plan";
import { listSoftware } from "@/modules/server-updater/store";
import SoftwareForm from "./software-form";
import UpdateForm from "./update-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Server-Software" };

const DECISIONS: Record<SoftwareDecision, string | null> = {
  current: null,
  update: "Update folgt beim nächsten Check",
  unknown: "Installierter Build unbekannt",
  manual: "Auto-Update ist aus",
  "no-canary": "Kein Testserver mit Auto-Update für diese Version",
  stage: "Wartet auf den Testserver",
  skipped: "Dieser Build wurde hier zurückgesetzt",
  blocked: "Angehalten, der Testserver wurde zurückgesetzt",
  window: "Wartet auf das Wartungsfenster",
};

export default async function SoftwarePage() {
  await requireUser();
  const [config, servers, rows, active] = await Promise.all([
    getModuleConfig("server-updater"),
    listServers(),
    listSoftware(),
    hasActiveJobs(),
  ]);
  const used = PROJECTS.filter((project) => rows.some((row) => row.project === project));
  const versions = new Map<Project, string[]>(
    await Promise.all(used.map(async (project) => [project, await versionsForDisplay(project)] as const)),
  );

  return (
    <>
      <AutoRefresh active={active} />
      <PageHeader
        title="Server-Software"
        subtitle="Paper- und Velocity-Builds deiner Server"
        aside={
          <ActionButton action={checkSoftwareNow} variant="secondary">
            <RefreshCw size={13} /> Jetzt prüfen
          </ActionButton>
        }
      />
      <div className="stack page-body">
        {!config.enabled && (
          <Alert tone="info">
            Das Modul ist abgeschaltet, es wird nichts aktualisiert. <Link href="/settings">Einstellungen</Link>
          </Alert>
        )}
        <Card title="Server" subtitle="Automatisch kommen nur neue Builds derselben Minecraft-Version" flush>
          {servers.length === 0 ? (
            <Empty icon={<Server size={20} />} title="Noch keine Server">
              <Link href="/servers">Server hinzufügen</Link>
            </Empty>
          ) : (
            <ul className="list">
              {servers.map((server) => {
                const row = rows.find((entry) => entry.server_id === server.id);
                const decision = row && planSoftware(row, rows, servers);
                return (
                  <li key={server.id} className="plugin-row">
                    <div className="plugin-head">
                      <div className="list-main">
                        <div className="list-title">
                          {server.name}
                          {Boolean(server.canary) && <Badge tone="info">Testserver zuerst</Badge>}
                          {row?.pending && <Badge tone="warning">Update läuft</Badge>}
                          {decision === "current" && row?.latest_build && <Badge tone="success">Aktuell</Badge>}
                        </div>
                        <div className="list-sub">
                          {row
                            ? `${row.project === "paper" ? "Paper" : "Velocity"} ${row.version ?? "unbekannt"}${row.build ? ` Build ${row.build}` : ""}`
                            : "Wird nicht überwacht"}
                          {row?.latest_build && row.latest_build !== row.build && ` · neuester Build ${row.latest_build}`}
                          {decision && DECISIONS[decision] && ` · ${DECISIONS[decision]}`}
                        </div>
                      </div>
                      {row && <span className="list-meta">geprüft {formatRelative(row.checked_at)}</span>}
                    </div>
                    {row?.last_error && <p className="text-danger small plugin-error">{row.last_error}</p>}
                    <div className="plugin-actions">
                      {row && !row.pending ? (
                        <UpdateForm
                          key={row.version}
                          serverId={server.id}
                          serverName={server.name}
                          current={row.version}
                          versions={versions.get(row.project) ?? []}
                        />
                      ) : (
                        <span />
                      )}
                      <SoftwareForm
                        serverId={server.id}
                        serverName={server.name}
                        project={row?.project ?? ""}
                        jarName={row?.jar_name ?? "server.jar"}
                        autoUpdate={Boolean(row?.auto_update)}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
