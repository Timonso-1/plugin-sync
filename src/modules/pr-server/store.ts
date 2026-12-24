import { randomUUID } from "node:crypto";
import { execute, query } from "../../lib/database";
import { getServer, type ServerRow } from "../../lib/db";
import { EXTERNAL_PREFIX, type PullRequest } from "./policy";

/** waiting = kein Platz frei, creating = wird eingerichtet, failed = Server steht, Plugin oder Start fehlerhaft */
export type PrStatus = "waiting" | "creating" | "running" | "failed" | "deleted";

export interface PrServerRow {
  id: number;
  repo: string;
  pr_number: number;
  external_id: string;
  panel_id: number | null;
  server_id: number | null;
  status: PrStatus;
  title: string;
  author: string;
  head_sha: string;
  comment_id: number | null;
  address: string | null;
  error: string | null;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
}

export const listPrServers = () => query<PrServerRow>("SELECT * FROM pr_servers ORDER BY status = 'deleted', id DESC LIMIT 100");

export async function getPrServer(id: number): Promise<PrServerRow | null> {
  return (await query<PrServerRow>("SELECT * FROM pr_servers WHERE id = ?", [id]))[0] ?? null;
}

export async function findPrServer(repo: string, number: number): Promise<PrServerRow | null> {
  return (await query<PrServerRow>("SELECT * FROM pr_servers WHERE repo = ? AND pr_number = ?", [repo, number]))[0] ?? null;
}

/** Legt den Eintrag an oder belebt einen gelöschten wieder. Jeder neue Server bekommt eine neue Kennung. */
export async function openPrServer(repo: string, pull: PullRequest): Promise<PrServerRow> {
  const existing = await findPrServer(repo, pull.number);
  if (!existing) {
    await execute(
      `INSERT INTO pr_servers (repo, pr_number, external_id, status, title, author, head_sha, created_at, updated_at)
       VALUES (?, ?, ?, 'waiting', ?, ?, ?, UTC_TIMESTAMP(), UTC_TIMESTAMP())`,
      [repo, pull.number, EXTERNAL_PREFIX + randomUUID(), pull.title.slice(0, 255), pull.author, pull.headSha],
    );
  } else {
    await updatePrServer(existing.id, {
      title: pull.title.slice(0, 255),
      author: pull.author,
      head_sha: pull.headSha,
      ...(existing.status === "deleted"
        ? { status: "waiting", external_id: EXTERNAL_PREFIX + randomUUID(), panel_id: null, server_id: null, address: null, error: null }
        : {}),
    });
  }
  return (await findPrServer(repo, pull.number))!;
}

type Changes = Partial<Omit<PrServerRow, "id" | "repo" | "pr_number" | "created_at" | "updated_at" | "expires_at">>;

export async function updatePrServer(id: number, changes: Changes): Promise<void> {
  const columns = Object.keys(changes) as (keyof Changes)[];
  const assignments = [...columns.map((column) => `${column} = ?`), "updated_at = UTC_TIMESTAMP()"];
  await execute(`UPDATE pr_servers SET ${assignments.join(", ")} WHERE id = ?`, [
    ...columns.map((column) => changes[column] ?? null),
    id,
  ]);
}

export async function setExpiry(id: number, hours: number): Promise<void> {
  await execute("UPDATE pr_servers SET expires_at = UTC_TIMESTAMP() + INTERVAL ? HOUR WHERE id = ?", [hours, id]);
}

/** Belegte Plätze, ohne den genannten Eintrag. */
export async function countOccupied(exceptId: number): Promise<number> {
  const [row] = await query<{ total: number }>(
    "SELECT COUNT(*) AS total FROM pr_servers WHERE status IN ('creating', 'running', 'failed') AND id <> ?",
    [exceptId],
  );
  return Number(row.total);
}

export const listActive = () =>
  query<PrServerRow & { expired: number }>(
    `SELECT *, COALESCE(expires_at < UTC_TIMESTAMP(), 0) AS expired FROM pr_servers WHERE status <> 'deleted' ORDER BY id`,
  );

/** Eintrag in der Servertabelle, damit Deploy und Verlauf dieselben Funktionen nutzen. */
export async function registerServer(row: PrServerRow, identifier: string): Promise<ServerRow> {
  const result = await execute(
    `INSERT INTO servers (name, pelican_id, plugin_dir, kind, auto_restart, start_check)
     VALUES (?, ?, '/plugins', 'pr', 0, 0) ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`,
    [`PR ${row.repo.split("/")[1]}#${row.pr_number}`.slice(0, 191), identifier],
  );
  const server = await getServer(result.insertId);
  if (!server || server.kind !== "pr") throw new Error("Dieser Server ist schon als eigener Server eingetragen");
  return server;
}

export async function unregisterServer(identifier: string): Promise<void> {
  await execute("DELETE FROM servers WHERE pelican_id = ? AND kind = 'pr'", [identifier]);
}

export async function managedIdentifiers(): Promise<string[]> {
  const rows = await query<{ pelican_id: string }>("SELECT pelican_id FROM servers WHERE kind = 'managed'");
  return rows.map((row) => row.pelican_id);
}
