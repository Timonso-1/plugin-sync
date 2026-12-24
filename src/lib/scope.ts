import type { AssignmentRow, PluginRow, Scope } from "./db";
import type { Ability } from "./permissions";

/** Einschränkung für Abfragen. Ohne Einschränkung erscheinen auch Einträge bereits entfernter Server. */
export function scopeFor(ability: Ability, visibleServers: { id: number }[]): Scope {
  return ability.canOn("view", "*") ? null : visibleServers.map((server) => server.id);
}

/** Wer Quellen verwaltet, sieht alle Plugins. Alle anderen nur, was auf ihren Servern liegt. */
export function visiblePlugins(ability: Ability, plugins: PluginRow[], assignments: AssignmentRow[]): PluginRow[] {
  if (ability.can("managePlugins") || ability.canOn("view", "*")) return plugins;
  const allowed = new Set(assignments.filter((entry) => ability.canOn("view", entry.server_id)).map((entry) => entry.plugin_id));
  return plugins.filter((plugin) => allowed.has(plugin.id));
}
