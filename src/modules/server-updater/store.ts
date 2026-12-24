import { execute, query } from "../../lib/database";
import type { Project } from "./papermc";

/** Zustand zwischen Tausch und bestätigtem Start. Überlebt einen Absturz des Workers. */
export interface Pending {
  fromVersion: string;
  fromBuild: number | null;
  toVersion: string;
  toBuild: number;
  /** Alte JAR im Backup-Ordner des Servers. */
  jarBackup: string;
  /** Backup von Pelican, vor dem Tausch erstellt. */
  panelBackup: string;
  /** Plugins, die schon vorher nicht luden und deshalb nicht dem Update angelastet werden. */
  knownErrors: string[];
  since: number;
}

export interface SoftwareRow {
  server_id: number;
  project: Project;
  jar_name: string;
  auto_update: number;
  version: string | null;
  build: number | null;
  verified_build: number | null;
  skipped_build: number | null;
  latest_build: number | null;
  backup_uuid: string | null;
  pending: string | null;
  last_error: string | null;
  checked_at: string | null;
}

export function listSoftware(): Promise<SoftwareRow[]> {
  return query<SoftwareRow>(
    "SELECT sw.* FROM server_software sw JOIN servers s ON s.id = sw.server_id AND s.kind = 'managed' ORDER BY s.name",
  );
}

export async function getSoftware(serverId: number): Promise<SoftwareRow | null> {
  return (await query<SoftwareRow>("SELECT * FROM server_software WHERE server_id = ?", [serverId]))[0] ?? null;
}

export async function saveSoftware(serverId: number, project: Project, jarName: string, autoUpdate: boolean): Promise<void> {
  const current = await getSoftware(serverId);
  if (current && current.project === project && current.jar_name === jarName) {
    await execute("UPDATE server_software SET auto_update = ? WHERE server_id = ?", [autoUpdate ? 1 : 0, serverId]);
    return;
  }
  await execute("REPLACE INTO server_software (server_id, project, jar_name, auto_update) VALUES (?, ?, ?, ?)", [
    serverId,
    project,
    jarName,
    autoUpdate ? 1 : 0,
  ]);
}

export async function deleteSoftware(serverId: number): Promise<void> {
  await execute("DELETE FROM server_software WHERE server_id = ? AND pending IS NULL", [serverId]);
}

type Changes = Partial<Omit<SoftwareRow, "server_id" | "checked_at" | "auto_update" | "project" | "jar_name">>;

export async function updateSoftware(serverId: number, changes: Changes): Promise<void> {
  const columns = Object.keys(changes) as (keyof Changes)[];
  if (!columns.length) return;
  await execute(
    `UPDATE server_software SET ${columns.map((column) => `${column} = ?`).join(", ")} WHERE server_id = ?`,
    [...columns.map((column) => changes[column] ?? null), serverId],
  );
}

export async function markSoftwareChecked(serverId: number, latestBuild: number | null, error: string | null): Promise<void> {
  await execute(
    "UPDATE server_software SET latest_build = ?, last_error = ?, checked_at = UTC_TIMESTAMP() WHERE server_id = ?",
    [latestBuild, error, serverId],
  );
}
