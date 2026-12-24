import { rollbackBackup } from "@/app/actions";
import type { BackupRow, ServerRow } from "@/lib/db";
import type { Ability } from "@/lib/permissions";
import { formatDateTime } from "@/lib/util";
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
      searchLabel={backups.length > 5 ? "Backup suchen" : undefined}
      columns={[
        { key: "plugin", label: "Plugin", sortable: true },
        { key: "action", label: "", align: "end" },
      ]}
      rows={backups.map((backup) => {
        const server = names.get(backup.server_id) ?? "Unbekannter Server";
        const version = backup.version ?? "unbekannte Version";
        return {
          id: backup.id,
          text: `${backup.plugin_name} ${version} ${server}`,
          sort: { plugin: backup.plugin_name },
          cells: {
            plugin: (
              <div className="cell-main">
                <strong>{backup.plugin_name}</strong>
                <span>
                  <span className="mono">{version}</span>
                  {showServer && ` · ${server}`} · {formatDateTime(backup.created_at)}
                </span>
              </div>
            ),
            action: ability.canOn("rollback", backup.server_id) && (
              <ActionButton
                action={rollbackBackup.bind(null, backup.id)}
                variant="secondary"
                pendingLabel="Setze zurück..."
                confirm={{
                  title: `${backup.plugin_name} zurücksetzen?`,
                  text: `Auf ${server} kommt Version ${version} zurück. Die jetzige Version wird dabei gesichert. Der Server startet neu, sofern das dort eingeschaltet ist.`,
                  label: "Zurücksetzen",
                }}
              >
                <Undo2 size={13} /> Zurücksetzen
              </ActionButton>
            ),
          },
        };
      })}
      empty={
        <Empty icon={<Undo2 size={20} />} title="Noch keine Backups">
          Beim nächsten Austausch wird die alte Version gesichert.
        </Empty>
      }
    />
  );
}
