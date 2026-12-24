import Link from "next/link";
import { DataTable, type Row } from "@/components/data-table";
import { Puzzle } from "@/components/icons";
import { Alert, Badge, Card, Empty } from "@/components/ui";
import type { AssignmentRow, PluginRow, ServerRow } from "@/lib/db";
import type { InstalledJar } from "@/lib/inventory";
import type { Ability } from "@/lib/permissions";
import { concerns, type LoadError } from "@/lib/server-log";
import { formatBytes } from "@/lib/util";
import RemoveForm from "../../installed/remove-form";
import { SOURCES } from "../../plugins/plugin-badges";

export interface MonitoredPlugin {
  plugin: PluginRow;
  entry: AssignmentRow;
}

/** Alles aus dem Plugin-Ordner, ergänzt um Überwachung und Ladefehler. */
export default async function InstalledPlugins({
  server,
  monitored,
  ability,
  jars,
  loadErrors,
}: {
  server: ServerRow;
  monitored: MonitoredPlugin[];
  ability: Ability;
  jars: Promise<InstalledJar[] | string>;
  loadErrors: Promise<LoadError[]>;
}) {
  const [installed, errors] = await Promise.all([jars, loadErrors]);
  const readable = typeof installed === "string" ? [] : installed;
  const sameName = (left: string | null | undefined, right: string | null | undefined) =>
    left != null && left.toLowerCase() === right?.toLowerCase();

  const rows: Row[] = readable.map((jar) => {
    const name = jar.meta?.name ?? jar.file.name;
    const watch = monitored.find(({ plugin }) => sameName(plugin.name, jar.meta?.name));
    const failure = errors.find((error) => concerns(error, { plugin_name: name, file_name: jar.file.name }));
    const twice = jar.meta !== null && readable.filter((other) => sameName(other.meta?.name, name)).length > 1;
    return {
      id: jar.file.name,
      href: watch && `/plugins/${watch.plugin.id}`,
      text: `${name} ${jar.file.name}`,
      sort: { name, state: failure || twice ? 0 : watch ? 1 : 2, size: jar.file.size },
      cells: {
        name: (
          <div className="cell-main">
            {watch ? <Link href={`/plugins/${watch.plugin.id}`}>{name}</Link> : <strong>{name}</strong>}
            <span className="mono">{jar.file.name}</span>
            {failure && <span className="text-danger">{failure.line.replace(/^(\[[^\]]*\]:? ?)+/, "")}</span>}
          </div>
        ),
        version: <span className="mono">{jar.meta?.version ?? "unbekannt"}</span>,
        state: (
          <span className="badges">
            {failure && <Badge tone="danger">Lädt nicht</Badge>}
            {twice && <Badge tone="danger">Doppelt</Badge>}
            {!jar.meta && <Badge tone="warning">Kein Plugin erkannt</Badge>}
            {jar.meta && <WatchState watch={watch} />}
          </span>
        ),
        size: <span className="muted">{formatBytes(jar.file.size)}</span>,
        actions: jar.meta && ability.canOn("remove", server.id) && (
          <RemoveForm plugin={jar.meta.name} servers={[{ id: server.id, name: server.name }]} />
        ),
      },
    };
  });

  // Zugewiesen, aber noch nicht auf dem Server
  for (const { plugin } of monitored) {
    if (readable.some((jar) => sameName(jar.meta?.name, plugin.name))) continue;
    const name = plugin.name ?? plugin.ref;
    rows.push({
      id: `plugin-${plugin.id}`,
      href: `/plugins/${plugin.id}`,
      text: `${name} ${plugin.ref}`,
      sort: { name, state: 1, size: null },
      cells: {
        name: (
          <div className="cell-main">
            <Link href={`/plugins/${plugin.id}`}>{name}</Link>
            <span>
              {SOURCES[plugin.source]} · <span className="mono">{plugin.ref}</span>
            </span>
          </div>
        ),
        version: <span className="faint">{typeof installed === "string" ? "unbekannt" : "nicht installiert"}</span>,
        state: <Badge>{typeof installed === "string" ? "Überwacht" : "Noch nicht verteilt"}</Badge>,
      },
    });
  }

  return (
    <Card
      title="Installierte Plugins"
      subtitle={`${typeof installed === "string" ? "" : `${readable.length} JARs in ${server.plugin_dir}, `}${monitored.length} werden auf Updates geprüft`}
      flush
    >
      {typeof installed === "string" && (
        <div className="card-pad">
          <Alert tone="danger">Plugin-Ordner nicht lesbar: {installed}</Alert>
        </div>
      )}
      <DataTable
        searchLabel="Plugin suchen"
        columns={[
          { key: "name", label: "Plugin", sortable: true },
          { key: "version", label: "Version" },
          { key: "state", label: "Stand", sortable: true },
          { key: "size", label: "Größe", sortable: true, wide: true },
          { key: "actions", label: "", align: "end", wide: true },
        ]}
        // Probleme zuerst, der Rest nach Namen
        rows={rows.toSorted(
          (a, b) =>
            Number(b.sort?.state === 0) - Number(a.sort?.state === 0) ||
            String(a.sort?.name).localeCompare(String(b.sort?.name), "de"),
        )}
        empty={<Empty icon={<Puzzle size={20} />} title="Keine Plugins gefunden" />}
      />
    </Card>
  );
}

function WatchState({ watch }: { watch: MonitoredPlugin | undefined }) {
  if (!watch) return <span className="muted">Nicht überwacht</span>;
  const { plugin, entry } = watch;
  if (plugin.latest_version === null) return <Badge>Noch nicht geprüft</Badge>;
  if (entry.installed_version === plugin.latest_version) return <Badge tone="success">Aktuell</Badge>;
  return <Badge tone="info">{`${plugin.latest_version} verfügbar`}</Badge>;
}
