import type { ServerRow } from "../../lib/db";
import { inWindow } from "../../lib/rollout";
import type { SoftwareRow } from "./store";

export type SoftwareDecision =
  | "current"
  | "update"
  /** Installierter Build unbekannt, z. B. selbst gebaut. */
  | "unknown"
  | "manual"
  | "no-canary"
  | "stage"
  | "skipped"
  | "blocked"
  | "window";

/**
 * Entscheidet über automatische Updates innerhalb derselben Minecraft-Version.
 * Ein neuer Build geht zuerst auf genau einen Testserver und erst nach dessen sauberem Start auf die übrigen.
 */
export function planSoftware(
  row: SoftwareRow,
  rows: SoftwareRow[],
  servers: ServerRow[],
  now = new Date(),
): SoftwareDecision {
  const latest = row.latest_build;
  if (row.version === null || row.build === null) return "unknown";
  if (latest === null || row.build >= latest) return "current";
  if (!row.auto_update) return "manual";
  if (row.skipped_build === latest) return "skipped";

  const isCanary = (id: number) => Boolean(servers.find((server) => server.id === id)?.canary);
  const canaries = rows
    .filter((entry) => entry.project === row.project && entry.version === row.version)
    .filter((entry) => entry.auto_update && isCanary(entry.server_id))
    .sort((a, b) => a.server_id - b.server_id);
  if (!canaries.length) return "no-canary";

  const first = canaries[0];
  if (first.server_id !== row.server_id) {
    if (first.skipped_build === latest) return "blocked";
    if ((first.verified_build ?? 0) < latest) return "stage";
  }
  const server = servers.find((entry) => entry.id === row.server_id);
  return server && inWindow(server, now) ? "update" : "window";
}
