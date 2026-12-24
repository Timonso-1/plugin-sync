import Link from "next/link";
import { DataTable } from "@/components/data-table";
import { Puzzle } from "@/components/icons";
import { Alert, Card, Empty } from "@/components/ui";
import type { ServerRow } from "@/lib/db";
import type { Ability } from "@/lib/permissions";
import type { PluginInfo } from "@/lib/plugin-health";
import RemoveForm from "../../installed/remove-form";
import { PluginStateBadge } from "./plugin-state";

export default async function PluginsTab({
  server,
  plugins,
  ability,
}: {
  server: ServerRow;
  plugins: Promise<PluginInfo[] | string>;
  ability: Ability;
}) {
  const loaded = await plugins;
  if (typeof loaded === "string") return <Alert tone="danger">Plugin-Ordner nicht lesbar: {loaded}</Alert>;
  const removable = ability.canOn("remove", server.id);

  return (
    <Card flush>
      <DataTable
        searchLabel="Plugin suchen"
        columns={[
          { key: "name", label: "Plugin", sortable: true },
          { key: "version", label: "Version" },
          { key: "state", label: "Stand" },
          ...(removable ? [{ key: "actions", label: "", align: "end" as const }] : []),
        ]}
        rows={loaded.map((info) => {
          // Der Dateiname hilft nur, wenn der Plugin-Name allein nicht eindeutig ist
          const file = info.state === "duplicate" ? info.file : null;
          return {
            id: info.key,
            href: info.watch ? `/plugins/${info.watch.plugin.id}` : undefined,
            text: `${info.name} ${info.file ?? ""}`,
            sort: { name: info.name },
            cells: {
              name: (
                <div className="cell-main">
                  {info.watch ? <Link href={`/plugins/${info.watch.plugin.id}`}>{info.name}</Link> : <strong>{info.name}</strong>}
                  {file && <span className="mono">{file}</span>}
                  {info.state === "failed" && <span className="text-danger">{info.detail}</span>}
                </div>
              ),
              version: <span className="mono">{info.version ?? <span className="faint">unbekannt</span>}</span>,
              state: <PluginStateBadge info={info} />,
              actions: info.identified && (
                <RemoveForm plugin={info.name} servers={[{ id: server.id, name: server.name }]} />
              ),
            },
          };
        })}
        empty={<Empty icon={<Puzzle size={20} />} title="Keine Plugins gefunden" />}
      />
    </Card>
  );
}
