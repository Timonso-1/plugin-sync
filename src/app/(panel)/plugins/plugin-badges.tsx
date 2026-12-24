import { Badge } from "@/components/ui";
import type { AssignmentRow, PluginRow, PluginSource } from "@/lib/db";

export const SOURCES: Record<PluginSource, string> = { github: "GitHub", modrinth: "Modrinth", hangar: "Hangar" };

export const isOutdated = (plugin: PluginRow, assignments: AssignmentRow[]) =>
  plugin.latest_version !== null && assignments.some((entry) => entry.installed_version !== plugin.latest_version);

export function PluginStatus({ plugin, assignments }: { plugin: PluginRow; assignments: AssignmentRow[] }) {
  if (plugin.last_error) return <Badge tone="danger">Fehler</Badge>;
  if (!assignments.length) return <Badge>Nur geprüft</Badge>;
  if (plugin.latest_version === null) return <Badge>Noch nicht geprüft</Badge>;
  return isOutdated(plugin, assignments) ? <Badge tone="info">Update verfügbar</Badge> : <Badge tone="success">Aktuell</Badge>;
}
