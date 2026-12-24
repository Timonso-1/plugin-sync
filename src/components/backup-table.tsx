import { rollbackBackup } from "@/app/actions";
import type { BackupRow, ServerRow } from "@/lib/db";
import type { Ability } from "@/lib/permissions";
import { formatDateTime, parseDbDate } from "@/lib/util";
import { ActionButton } from "./action-button";
import { DataTable } from "./data-table";
import { Undo2 } from "./icons";
import { Empty } from "./ui";

export function BackupTable({
  backups,
  servers,
  ability,
  showServer,
}: {
  backups: BackupRow[];
  servers: Pick<ServerRow, "id" | "name">[];
  ability: Ability;
  showServer?: boolean;
}) {
  const names = new Map(servers.map((server) => [server.id, server.name]));
  return (
    <DataTable
      searchLabel={backups.length > 5 ? "Plugin oder Server suchen" : undefined}
      columns={[
        { key: "plugin", label: "Plugin", sortable: true },
        ...(showServer ? [{ key: "server", label: "Server", sortable: true }] : []),
        { key: "time", label: "Gesichert am", sortable: true, wide: true },
        { key: "action", label: "", align: "end" as const },
      ]}
      rows={backups.map((backup) => {
        const server = names.get(backup.server_id) ?? "Unbekannter Server";
        const version = backup.version ?? "unbekannte Version";
        return {
          id: backup.id,
          text: `${backup.plugin_name} ${version} ${server}`,
          sort: { plugin: backup.plugin_name, server, time: parseDbDate(backup.created_at).getTime() },
          cells: {
            plugin: (
              <div className="cell-main">
                <strong>{backup.plugin_name}</strong>
                <span className="mono">{version}</span>
              </div>
            ),
            server,
            time: <span className="muted">{formatDateTime(backup.created_at)}</span>,
            action: ability.canOn("rollback", backup.server_id) && (
              <ActionButton
                action={rollbackBackup.bind(null, backup.id)}
                variant="secondary"
                pendingLabel="Setze zurück..."
                confirm={{
                  title: `${backup.plugin_name} ${version} zurückholen?`,
                  text: `Auf ${server} kommt Version ${version} zurück. Die jetzige Version wird dabei gesichert. Der Server startet neu, sofern das dort eingeschaltet ist.`,
                  label: "Zurückholen",
                }}
              >
                <Undo2 size={13} /> Zurückholen
              </ActionButton>
            ),
          },
        };
      })}
      empty={
        <Empty icon={<Undo2 size={20} />} title="Noch keine alten Versionen">
          Sobald ein Plugin ersetzt wird, liegt die vorherige Version hier.
        </Empty>
      }
    />
  );
}
