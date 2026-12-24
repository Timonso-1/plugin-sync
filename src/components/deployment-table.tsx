import { History } from "./icons";
import type { DeploymentRow } from "@/lib/db";
import { formatDateTime } from "@/lib/util";
import { DataTable } from "./data-table";
import { Badge, Empty, StatusBadge } from "./ui";

/** Verlauf als Tabelle, genutzt auf Dashboard, Verlauf und den Detailseiten. */
export function DeploymentTable({ entries, hide }: { entries: DeploymentRow[]; hide?: "server" | "plugin" }) {
  return (
    <DataTable
      columns={[
        { key: "plugin", label: "Plugin" },
        { key: "server", label: "Server" },
        { key: "status", label: "Ergebnis" },
        { key: "time", label: "Zeit", align: "end" as const, wide: true },
      ].filter((column) => column.key !== hide)}
      rows={entries.map((entry) => ({
        id: entry.id,
        cells: {
          plugin: <PluginCell entry={entry} />,
          // Ohne die Plugin-Spalte steht die Version beim Server
          server: hide === "plugin" ? <PluginCell entry={entry} title={entry.server_name} /> : entry.server_name,
          status: (
            <span className="badges">
              <StatusBadge status={entry.status} action={entry.action} />
              {entry.trigger === "auto" && <Badge tone="info">Auto</Badge>}
            </span>
          ),
          time: <span className="muted">{formatDateTime(entry.created_at)}</span>,
        },
      }))}
      empty={<Empty icon={<History size={20} />} title="Keine Einträge" />}
    />
  );
}

function PluginCell({ entry, title = entry.plugin_name }: { entry: DeploymentRow; title?: string }) {
  return (
    <div className="cell-main">
      <strong>{title}</strong>
      <span className="mono">{entry.version ?? "unbekannte Version"}</span>
      {entry.message && <span className={entry.status === "error" ? "text-danger" : undefined}>{entry.message}</span>}
    </div>
  );
}
