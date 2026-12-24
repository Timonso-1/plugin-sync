import type { AssignmentRow, PluginRow, ServerRow } from "./db";
import { minutesOfDay } from "./util";

/**
 * deploy  jetzt ausrollen
 * stage   wartet, bis der Testserver mit dieser Version sauber gestartet ist
 * blocked der Testserver wurde wegen dieser Version zurückgesetzt
 * window  außerhalb des Wartungsfensters
 */
export type Decision = "deploy" | "stage" | "blocked" | "window";

const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

/** Ein Fenster darf über Mitternacht gehen, z. B. 22:00 bis 06:00. */
export function inWindow(server: Pick<ServerRow, "window_start" | "window_end">, now = new Date()): boolean {
  if (!server.window_start || !server.window_end) return true;
  const start = toMinutes(server.window_start);
  const end = toMinutes(server.window_end);
  const current = minutesOfDay(now);
  return start <= end ? current >= start && current < end : current >= start || current < end;
}

/** Entscheidet für jeden zugeordneten Server, der die Version noch nicht hat. */
export function planRollout(
  plugin: Pick<PluginRow, "auto_update">,
  assignments: AssignmentRow[],
  servers: ServerRow[],
  version: string,
  options: { force?: boolean; now?: Date } = {},
): Map<number, Decision> {
  const plan = new Map<number, Decision>();
  if (!plugin.auto_update && !options.force) return plan;

  const byId = new Map(servers.map((server) => [server.id, server]));
  const canaries = assignments.filter((entry) => byId.get(entry.server_id)?.canary);
  const blocked = canaries.some((entry) => entry.skipped_version === version);
  const verified = canaries.every((entry) => entry.verified_version === version);

  for (const entry of assignments) {
    const server = byId.get(entry.server_id);
    if (!server || entry.installed_version === version) continue;
    if (options.force) {
      plan.set(server.id, "deploy");
      continue;
    }
    if (entry.skipped_version === version) continue;
    if (!server.canary && blocked) plan.set(server.id, "blocked");
    else if (!server.canary && !verified) plan.set(server.id, "stage");
    else plan.set(server.id, inWindow(server, options.now) ? "deploy" : "window");
  }
  return plan;
}
