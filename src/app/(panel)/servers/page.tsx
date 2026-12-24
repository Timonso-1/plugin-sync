import { Plus, RotateCw, Server, Trash2 } from "@/components/icons";
import { Suspense } from "react";
import { importServer, removeServer, restartServer } from "@/app/actions";
import { ActionButton } from "@/components/action-button";
import { SubmitButton } from "@/components/submit-button";
import { Alert, Badge, Card, Empty, PageHeader } from "@/components/ui";
import { listServers } from "@/lib/db";
import { listPelicanServers, serverStatus, type PelicanServer } from "@/lib/pelican";
import { requireUser } from "@/lib/session";
import { errorMessage } from "@/lib/util";
import AddServerForm from "./add-server-form";
import EditServerForm from "./edit-server-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Server" };

export default async function ServersPage() {
  await requireUser();
  const servers = await listServers();

  let remote: PelicanServer[] = [];
  let remoteError: string | null = null;
  try {
    remote = await listPelicanServers();
  } catch (error) {
    remoteError = errorMessage(error);
  }
  const known = new Set(servers.map((server) => server.pelican_id));
  const available = remote.filter((server) => !known.has(server.identifier));

  return (
    <>
      <PageHeader title="Server" subtitle="Zielserver aus deinem Pelican-Panel" />

      <div className="grid-main">
        <Card title="Angelegte Server" subtitle={`${servers.length} Server`} flush>
          {servers.length === 0 ? (
            <Empty icon={<Server size={20} />} title="Noch keine Server">
              Übernimm sie rechts direkt aus Pelican.
            </Empty>
          ) : (
            <ul className="list">
              {servers.map((server) => (
                <li key={server.id} className="plugin-row">
                  <div className="plugin-head">
                    <div className="list-main">
                      <div className="list-title">
                        {server.name}
                        {Boolean(server.canary) && <Badge tone="info">Testserver zuerst</Badge>}
                        <Suspense fallback={<Badge>Status...</Badge>}>
                          <StateBadge pelicanId={server.pelican_id} />
                        </Suspense>
                      </div>
                      <div className="list-sub">
                        <span className="mono">{server.pelican_id}</span> · {server.plugin_dir}
                        {!server.auto_restart && " · kein automatischer Neustart"}
                        {server.window_start && ` · Updates ${server.window_start} bis ${server.window_end}`}
                        {Boolean(server.only_empty) && " · nur ohne Spieler"}
                      </div>
                    </div>
                    <div className="row-actions">
                      <ActionButton
                        action={restartServer.bind(null, server.id)}
                        variant="secondary"
                        pendingLabel="Starte neu..."
                        confirm={`${server.name} jetzt neu starten?`}
                      >
                        <RotateCw size={13} /> Neustart
                      </ActionButton>
                      <form action={removeServer.bind(null, server.id)}>
                        <SubmitButton
                          variant="ghost"
                          size="sm"
                          title={`${server.name} entfernen`}
                          confirm={`${server.name} aus PluginSync entfernen? Auf dem Server selbst wird nichts gelöscht. Backups bleiben dort liegen, lassen sich hier aber nicht mehr zurückspielen.`}
                        >
                          <Trash2 size={14} />
                        </SubmitButton>
                      </form>
                    </div>
                  </div>
                  <EditServerForm server={server} />
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="stack">
          <Card title="Aus Pelican übernehmen" subtitle="Server, auf die dein API-Key Zugriff hat" flush>
            {remoteError ? (
              <div className="card-pad">
                <Alert tone="danger">Pelican nicht erreichbar: {remoteError}</Alert>
              </div>
            ) : available.length === 0 ? (
              <Empty title="Alles übernommen">Alle Server deines API-Keys sind angelegt.</Empty>
            ) : (
              <ul className="list">
                {available.map((server) => (
                  <li key={server.identifier} className="list-row">
                    <div className="list-main">
                      <div className="list-title">{server.name}</div>
                      <div className="list-sub mono">{server.identifier}</div>
                    </div>
                    <form action={importServer.bind(null, server.name, server.identifier)}>
                      <SubmitButton variant="secondary" size="sm">
                        <Plus size={14} /> Übernehmen
                      </SubmitButton>
                    </form>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <AddServerForm />
        </div>
      </div>
    </>
  );
}

const STATES: Record<string, { tone: "success" | "warning" | "neutral"; label: string }> = {
  running: { tone: "success", label: "Läuft" },
  starting: { tone: "warning", label: "Startet" },
  stopping: { tone: "warning", label: "Stoppt" },
  offline: { tone: "neutral", label: "Offline" },
};

async function StateBadge({ pelicanId }: { pelicanId: string }) {
  const state = await serverStatus(pelicanId).then(
    (status) => status.state,
    () => null,
  );
  if (state === null) return <Badge tone="danger">Nicht erreichbar</Badge>;
  const { tone, label } = STATES[state] ?? { tone: "neutral" as const, label: state };
  return <Badge tone={tone}>{label}</Badge>;
}
