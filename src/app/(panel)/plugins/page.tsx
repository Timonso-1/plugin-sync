import { FileText, Puzzle, RefreshCw, Trash2 } from "@/components/icons";
import { checkUpdates, removePlugin, toggleAutoUpdate, updatePluginNow } from "@/app/actions";
import { ActionButton } from "@/components/action-button";
import { AutoRefresh } from "@/components/auto-refresh";
import { InfoDialog } from "@/components/info-dialog";
import { Badge, Card, Empty, PageHeader } from "@/components/ui";
import { listAssignments, listPlugins, listServers, type AssignmentRow, type PluginRow, type PluginSource, type ServerRow } from "@/lib/db";
import { planRollout, type Decision } from "@/lib/rollout";
import { hasActiveJobs } from "@/lib/jobs";
import { requireUser } from "@/lib/session";
import { formatRelative } from "@/lib/util";
import { AddPluginDialog, AssignServersDialog, EditPluginDialog } from "./plugin-dialogs";

export const dynamic = "force-dynamic";
export const metadata = { title: "Plugins" };

export default async function PluginsPage() {
  await requireUser();
  const [plugins, servers, assignments, active] = await Promise.all([
    listPlugins(),
    listServers(),
    listAssignments(),
    hasActiveJobs(),
  ]);
  const options = servers.map(({ id, name }) => ({ id, name }));

  return (
    <>
      <AutoRefresh active={active} />
      <PageHeader
        title="Plugins"
        subtitle="Quellen für den automatischen Update-Check"
        aside={
          <>
            {plugins.length > 0 && (
              <ActionButton action={checkUpdates} variant="secondary" size="md">
                <RefreshCw size={15} /> Auf Updates prüfen
              </ActionButton>
            )}
            <AddPluginDialog servers={options} />
          </>
        }
      />

      <div className="stack page-body">
        <Card title="Überwachte Plugins" subtitle={`${plugins.length} eingetragen`} flush>
          {plugins.length === 0 ? (
            <Empty icon={<Puzzle size={20} />} title="Noch keine Plugins">
              Füge oben rechts dein erstes Plugin hinzu.
            </Empty>
          ) : (
            <ul className="list">
              {plugins.map((plugin) => (
                <PluginItem
                  key={plugin.id}
                  plugin={plugin}
                  servers={servers}
                  assignments={assignments.filter((entry) => entry.plugin_id === plugin.id)}
                />
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}

const SOURCES: Record<PluginSource, string> = { github: "GitHub", modrinth: "Modrinth", hangar: "Hangar" };
const DECISIONS: Record<Decision, string | null> = {
  deploy: null,
  stage: "wartet auf den Testserver",
  blocked: "angehalten, Testserver wurde zurückgesetzt",
  window: "wartet auf das Wartungsfenster",
};

function PluginItem({
  plugin,
  servers,
  assignments,
}: {
  plugin: PluginRow;
  servers: ServerRow[];
  assignments: AssignmentRow[];
}) {
  const byServer = new Map(assignments.map((entry) => [entry.server_id, entry]));
  const outdated =
    plugin.latest_version !== null && assignments.some((entry) => entry.installed_version !== plugin.latest_version);
  const name = plugin.name ?? plugin.ref;
  const plan = plugin.latest_version
    ? planRollout(plugin, assignments, servers, plugin.latest_version)
    : new Map<number, Decision>();

  return (
    <li className="plugin-row">
      <div className="plugin-head">
        <div className="list-main">
          <div className="list-title">
            {name}
            <Badge tone={plugin.source === "github" ? "neutral" : "success"}>{SOURCES[plugin.source]}</Badge>
            {!plugin.stable_only && <Badge tone="warning">inkl. Beta</Badge>}
            {outdated && <Badge tone="info">Update verfügbar</Badge>}
          </div>
          <div className="list-sub">
            <span className="mono">{plugin.ref}</span>
            {plugin.loaders && ` · ${plugin.loaders}`}
            {plugin.game_version && ` · MC ${plugin.game_version}`}
          </div>
        </div>
        <div className="plugin-version">
          <span className="mono">{plugin.latest_version ?? plugin.current_version ?? "Version unbekannt"}</span>
          <span className="muted small">geprüft {formatRelative(plugin.last_checked)}</span>
        </div>
      </div>

      {plugin.last_error && <p className="text-danger small plugin-error">{plugin.last_error}</p>}

      {assignments.length > 0 ? (
        <ul className="version-list">
          {servers
            .filter((server) => byServer.has(server.id))
            .map((server) => {
              const entry = byServer.get(server.id)!;
              const current = entry.installed_version !== null && entry.installed_version === plugin.latest_version;
              const skipped = entry.skipped_version !== null && entry.skipped_version === plugin.latest_version;
              return (
                <li key={server.id}>
                  <span className={`dot${current ? " dot-on" : ""}`} />
                  <span>{server.name}</span>
                  <span className="mono muted">{entry.installed_version ?? "noch nicht verteilt"}</span>
                  {current && entry.verified_version !== entry.installed_version && (
                    <span className="muted small">Start noch nicht geprüft</span>
                  )}
                  {DECISIONS[plan.get(server.id) ?? "deploy"] && (
                    <span className="muted small">{DECISIONS[plan.get(server.id)!]}</span>
                  )}
                  {skipped && <span className="text-warning small">{entry.skipped_version} wird übersprungen</span>}
                </li>
              );
            })}
        </ul>
      ) : (
        <p className="muted small plugin-hint">Keinem Server zugewiesen, wird nur geprüft.</p>
      )}

      <div className="plugin-actions">
        <div className="row-actions">
          {servers.length > 0 && (
            <AssignServersDialog
              plugin={plugin}
              servers={servers.map(({ id, name }) => ({ id, name }))}
              assigned={[...byServer.keys()]}
            />
          )}
          <EditPluginDialog plugin={plugin} />
          {plugin.latest_changelog && (
            <InfoDialog
              title={`Änderungen in ${plugin.latest_version}`}
              trigger={
                <>
                  <FileText size={13} /> Änderungen
                </>
              }
            >
              <pre className="changelog">{plugin.latest_changelog}</pre>
              {plugin.latest_url && (
                <a href={plugin.latest_url} target="_blank" rel="noreferrer" className="small">
                  Auf der Projektseite öffnen
                </a>
              )}
            </InfoDialog>
          )}
        </div>

        <div className="row-actions">
          <ActionButton action={toggleAutoUpdate.bind(null, plugin.id, !plugin.auto_update)} variant="secondary">
            <span className={`dot${plugin.auto_update ? " dot-on" : ""}`} />
            Auto-Update {plugin.auto_update ? "an" : "aus"}
          </ActionButton>
          {assignments.length > 0 && (
            <ActionButton
              action={updatePluginNow.bind(null, plugin.id)}
              variant="secondary"
              pendingLabel="Aktualisiere..."
              confirm={{
                title: `${name} jetzt aktualisieren?`,
                text: `Die neueste Version geht sofort an ${assignments.length === 1 ? "einen Server" : `alle ${assignments.length} Server`}, ohne Testserver zuerst und ohne Wartungsfenster. Laufende Server starten neu, sofern das dort eingeschaltet ist.`,
                label: "Aktualisieren",
              }}
            >
              <RefreshCw size={13} /> Aktualisieren
            </ActionButton>
          )}
          <ActionButton
            action={removePlugin.bind(null, plugin.id)}
            variant="ghost"
            title={`${name} entfernen`}
            confirm={{
              title: `${name} aus PluginSync entfernen?`,
              text: "Es wird nicht mehr aktualisiert. Auf den Servern bleibt das Plugin installiert.",
              label: "Entfernen",
              danger: true,
            }}
          >
            <Trash2 size={14} />
          </ActionButton>
        </div>
      </div>
    </li>
  );
}
