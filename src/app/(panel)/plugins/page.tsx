import { Puzzle, RefreshCw, Trash2 } from "@/components/icons";
import { removePlugin, savePluginServers, toggleAutoUpdate, updatePluginNow } from "@/app/actions";
import { ActionButton } from "@/components/action-button";
import { SubmitButton } from "@/components/submit-button";
import { Badge, Card, Empty, PageHeader } from "@/components/ui";
import { listAssignments, listPlugins, listServers, type AssignmentRow, type PluginRow, type ServerRow } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { formatRelative } from "@/lib/util";
import AddPluginForm from "./add-plugin-form";
import EditPluginForm from "./edit-plugin-form";
import UpdateButton from "./update-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Plugins" };

export default async function PluginsPage() {
  await requireUser();
  const [plugins, servers, assignments] = await Promise.all([listPlugins(), listServers(), listAssignments()]);

  return (
    <>
      <PageHeader
        title="Plugins"
        subtitle="Quellen für den automatischen Update-Check"
        aside={<UpdateButton disabled={plugins.length === 0} />}
      />

      <div className="grid-main">
        <Card title="Überwachte Plugins" subtitle={`${plugins.length} eingetragen`} flush>
          {plugins.length === 0 ? (
            <Empty icon={<Puzzle size={20} />} title="Noch keine Plugins">
              Lege dein erstes Plugin über das Formular an.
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

        <div className="stack">
          <AddPluginForm servers={servers.map(({ id, name }) => ({ id, name }))} />
        </div>
      </div>
    </>
  );
}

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

  return (
    <li className="plugin-row">
      <div className="plugin-head">
        <div className="list-main">
          <div className="list-title">
            {name}
            <Badge tone={plugin.source === "github" ? "neutral" : "success"}>
              {plugin.source === "github" ? "GitHub" : "Modrinth"}
            </Badge>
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
                  {skipped && <span className="text-warning small">{entry.skipped_version} wird übersprungen</span>}
                </li>
              );
            })}
        </ul>
      ) : (
        <p className="muted small plugin-hint">Keinem Server zugewiesen, wird nur geprüft.</p>
      )}

      <div className="plugin-actions">
        {/* key erzwingt neue Vorgabewerte, wenn sich die Zuordnung ändert */}
        <form
          key={assignments.map((entry) => entry.server_id).join()}
          action={savePluginServers.bind(null, plugin.id)}
          className="chip-form"
        >
          {servers.map((server) => (
            <label key={server.id} className="chip">
              <input type="checkbox" name="servers" value={server.id} defaultChecked={byServer.has(server.id)} />
              <span>{server.name}</span>
            </label>
          ))}
          {servers.length > 0 && (
            <SubmitButton variant="ghost" size="sm" pendingLabel="Speichere">
              Speichern
            </SubmitButton>
          )}
        </form>

        <div className="row-actions">
          {assignments.length > 0 && (
            <ActionButton
              action={updatePluginNow.bind(null, plugin.id)}
              variant="secondary"
              pendingLabel="Aktualisiere..."
              title="Neueste Version jetzt auf alle zugewiesenen Server verteilen"
            >
              <RefreshCw size={13} /> Aktualisieren
            </ActionButton>
          )}
          <form action={toggleAutoUpdate.bind(null, plugin.id, !plugin.auto_update)}>
            <SubmitButton variant="secondary" size="sm">
              <span className={`dot${plugin.auto_update ? " dot-on" : ""}`} />
              Auto-Update {plugin.auto_update ? "an" : "aus"}
            </SubmitButton>
          </form>
          <form action={removePlugin.bind(null, plugin.id)}>
            <SubmitButton
              variant="ghost"
              size="sm"
              title={`${name} entfernen`}
              confirm={`${name} aus PluginSync entfernen? Auf den Servern bleibt das Plugin installiert.`}
            >
              <Trash2 size={14} />
            </SubmitButton>
          </form>
        </div>
      </div>

      <EditPluginForm plugin={plugin} />
    </li>
  );
}
