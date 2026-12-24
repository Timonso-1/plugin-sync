import { execute, query } from "./database";

export interface AuditRow {
  id: number;
  /** provider:accountId, bleibt auch nach einer Namensänderung gleich. */
  actor: string;
  actor_name: string;
  action: string;
  target: string | null;
  created_at: string;
}

export interface Actor {
  id?: string;
  name?: string | null;
}

/** Bezeichnung und Auffälligkeit jeder protokollierten Aktion. */
export const AUDIT_ACTIONS = {
  "login.ok": { label: "Angemeldet", tone: "neutral" },
  "login.denied": { label: "Anmeldung abgelehnt", tone: "danger" },
  "deploy.upload": { label: "Plugins hochgeladen", tone: "success" },
  "deploy.rollback": { label: "Version zurückgesetzt", tone: "warning" },
  "deploy.remove": { label: "Plugin vom Server entfernt", tone: "danger" },
  "server.add": { label: "Server angelegt", tone: "success" },
  "server.edit": { label: "Server geändert", tone: "neutral" },
  "server.restart": { label: "Neustart ausgelöst", tone: "warning" },
  "server.remove": { label: "Server entfernt", tone: "danger" },
  "plugin.add": { label: "Plugin hinzugefügt", tone: "success" },
  "plugin.edit": { label: "Plugin geändert", tone: "neutral" },
  "plugin.update": { label: "Update angestoßen", tone: "info" },
  "plugin.remove": { label: "Plugin entfernt", tone: "danger" },
  "settings.updater": { label: "Server-Updater geändert", tone: "warning" },
  "settings.pr": { label: "PR-Testserver geändert", tone: "warning" },
  "software.edit": { label: "Server-Software eingerichtet", tone: "neutral" },
  "software.update": { label: "Server-Update angestoßen", tone: "warning" },
  "pr.delete": { label: "PR-Testserver gelöscht", tone: "danger" },
  "pr.deploy": { label: "PR-Testserver neu deployt", tone: "info" },
} as const;

export type AuditAction = keyof typeof AUDIT_ACTIONS;

const KEEP_DAYS = 180;

/**
 * Hält fest, wer was angestoßen hat. Wird vor der Aktion aufgerufen: Lässt sich der Eintrag
 * nicht schreiben, passiert auch nichts unbemerkt.
 */
export async function audit(actor: Actor, action: AuditAction, target?: string): Promise<void> {
  await execute("INSERT INTO audit_log (actor, actor_name, action, target, created_at) VALUES (?, ?, ?, ?, UTC_TIMESTAMP())", [
    (actor.id ?? "unbekannt").slice(0, 191),
    (actor.name ?? "Unbekannt").slice(0, 191),
    action,
    target ? target.slice(0, 500) : null,
  ]);
}

export function listAudit(limit: number, offset: number): Promise<AuditRow[]> {
  return query<AuditRow>("SELECT * FROM audit_log ORDER BY id DESC LIMIT ? OFFSET ?", [limit, offset]);
}

export async function countAudit(): Promise<number> {
  const [row] = await query<{ total: number }>("SELECT COUNT(*) AS total FROM audit_log");
  return Number(row.total);
}

export async function pruneAudit(): Promise<void> {
  await execute("DELETE FROM audit_log WHERE created_at < UTC_TIMESTAMP() - INTERVAL ? DAY", [KEEP_DAYS]);
}
