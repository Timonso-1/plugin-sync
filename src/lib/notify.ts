import type { ServerResult } from "./deploy";
import { errorMessage } from "./util";

interface Embed {
  title: string;
  description?: string;
  color: number;
  fields?: { name: string; value: string }[];
}

const COLORS = { success: 0x23a55a, danger: 0xda373c };

/** Namen und Fehlertexte stammen aus JARs und fremden APIs, dürfen also nicht als Markdown wirken. */
function clean(text: string, max: number): string {
  const short = text.length > max ? `${text.slice(0, max - 1)}…` : text;
  return short.replace(/[\\*_~`|<>#[\]()]/g, "\\$&").replace(/@/g, "@\u200b");
}

async function send(embeds: Embed[]): Promise<void> {
  const url = process.env.DISCORD_WEBHOOK_URL;
  if (!url || !embeds.length) return;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        allowed_mentions: { parse: [] },
        embeds: embeds.map((embed) => ({ ...embed, footer: { text: "PluginSync" }, timestamp: new Date().toISOString() })),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    // Die URL enthält das Webhook-Geheimnis und gehört deshalb nicht ins Log
    if (!response.ok) console.error(`[notify] Discord antwortet mit ${response.status}`);
  } catch (error) {
    console.error("[notify] Discord nicht erreichbar:", errorMessage(error).replaceAll(url, "<webhook>"));
  }
}

export interface UpdateReport {
  updated: { name: string; from: string | null; to: string; servers: string[] }[];
  /** Nur neue Fehler, sonst käme dieselbe Meldung bei jedem Check. */
  failures: { name: string; error: string }[];
  results: ServerResult[];
}

const MAX_FIELDS = 20;

function fieldsOf<T>(items: T[], toField: (item: T) => { name: string; value: string }) {
  const fields = items.slice(0, MAX_FIELDS).map(toField);
  if (items.length > MAX_FIELDS) fields.push({ name: "Weitere", value: String(items.length - MAX_FIELDS) });
  return fields;
}

export function buildUpdateEmbeds({ updated, failures, results }: UpdateReport): Embed[] {
  const embeds: Embed[] = [];
  if (updated.length) {
    const restarted = results.filter((result) => result.restarted).map((result) => result.server);
    embeds.push({
      title: updated.length === 1 ? "1 Plugin aktualisiert" : `${updated.length} Plugins aktualisiert`,
      description: restarted.length ? `Neu gestartet: ${clean(restarted.join(", "), 500)}` : "Kein Server neu gestartet",
      color: COLORS.success,
      fields: fieldsOf(updated, ({ name, from, to, servers }) => ({
        name: name.slice(0, 200),
        value: `${from && from !== to ? `${clean(from, 60)} auf ` : ""}${clean(to, 60)}\n${clean(servers.join(", "), 300)}`,
      })),
    });
  }
  const problems = [
    ...failures.map(({ name, error }) => ({ name, error })),
    // Hier nur gescheiterte Neustarts. Ist der Ordner nicht lesbar, steckt das schon in failures.
    ...results
      .filter((result) => result.error && result.outcomes.some((outcome) => outcome.status === "success"))
      .map((result) => ({ name: result.server, error: result.error! })),
  ];
  if (problems.length) {
    embeds.push({
      title: "Update fehlgeschlagen",
      color: COLORS.danger,
      fields: fieldsOf(problems, ({ name, error }) => ({ name: name.slice(0, 200), value: clean(error, 180) })),
    });
  }
  return embeds;
}

export function notifyUpdates(report: UpdateReport): Promise<void> {
  return send(buildUpdateEmbeds(report));
}

export function notifyProblem(title: string, description: string): Promise<void> {
  return send([{ title: title.slice(0, 200), description: clean(description, 1500), color: COLORS.danger }]);
}

export function notifyInfo(title: string, description: string): Promise<void> {
  return send([{ title: title.slice(0, 200), description: clean(description, 1500), color: COLORS.success }]);
}
