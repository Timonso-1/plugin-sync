export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Ein weiterer Versuch der Aufgabe würde nichts ändern oder schaden. */
export class PermanentError extends Error {}

export function splitList(value: string | null | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

/** Führt work für alle Einträge aus, aber höchstens limit gleichzeitig. Reihenfolge bleibt erhalten. */
export async function mapLimit<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** Nimmt neben "owner/repo" bzw. dem Slug auch die komplette Projekt-URL an. Gibt null zurück, wenn nichts passt. */
export function parseSourceRef(source: "github" | "modrinth" | "hangar", value: string): string | null {
  const input = value.trim();
  if (source === "github") {
    const path = input.replace(/^(https?:\/\/)?(www\.)?github\.com\//i, "").replace(/\.git$/, "");
    const [owner, repo] = path.split("/");
    const valid = (part: string | undefined) => part !== undefined && /^[\w.-]+$/.test(part) && !/^\.+$/.test(part);
    const isUrl = path !== input;
    if (!valid(owner) || !valid(repo) || (!isUrl && path.split("/").length !== 2)) return null;
    return `${owner}/${repo}`;
  }
  if (source === "hangar") {
    const slug = input.match(/hangar\.papermc\.io\/[^/?#]+\/([^/?#]+)/i)?.[1] ?? input;
    return /^[\w-]{1,64}$/.test(slug) ? slug : null;
  }
  const slug = input.match(/modrinth\.com\/[a-z]+\/([^/?#]+)/i)?.[1] ?? input;
  return /^[\w!@$()`.+,"\-']{3,64}$/.test(slug) ? slug : null;
}

/** Nur der reine Dateiname mit .jar-Endung, sonst null. Verhindert Pfade wie "../server.jar". */
export function safeJarName(value: string): string | null {
  const name = value.split(/[\\/]/).pop()?.trim() ?? "";
  return /^[^\x00-\x1f]{1,200}\.jar$/i.test(name) && !name.startsWith(".") ? name : null;
}

/** Plugin-Ordner aus einem Formular. null für den Hauptordner und alles, was aus Punkten dorthin führt. */
export function parsePluginDir(value: string): string | null {
  const directory = `/${value || "plugins"}`.replace(/\/+/g, "/").replace(/(.)\/$/, "$1");
  return directory === "/" || directory.split("/").some((part) => part === "." || part === "..") ? null : directory;
}

/** Gibt "HH:MM" zurück, null bei leerer Eingabe und undefined bei ungültiger. */
export function parseTime(value: string): string | null | undefined {
  if (!value.trim()) return null;
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value.trim()) ? value.trim() : undefined;
}

/** Nimmt "host:port" an, z. B. "10.0.0.5:25565". */
export function parseAddress(value: string): { host: string; port: number } | null {
  const match = value.trim().match(/^([\w.-]{1,200}):(\d{1,5})$/);
  const port = Number(match?.[2]);
  return match && port > 0 && port < 65_536 ? { host: match[1], port } : null;
}

const TIME_ZONE = process.env.TZ_DISPLAY ?? "Europe/Berlin";

/** Die Datenbank liefert UTC als "YYYY-MM-DD HH:MM:SS" ohne Zeitzone. */
export function parseDbDate(value: string): Date {
  return new Date(`${value.replace(" ", "T")}Z`);
}

export function formatDateTime(value: string | null): string {
  if (!value) return "-";
  return parseDbDate(value).toLocaleString("de-DE", {
    timeZone: TIME_ZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatRelative(value: string | null): string {
  if (!value) return "nie";
  const minutes = Math.round((Date.now() - parseDbDate(value).getTime()) / 60_000);
  if (minutes < 1) return "gerade eben";
  if (minutes < 60) return `vor ${minutes} Min.`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `vor ${hours} Std.`;
  return formatDateTime(value);
}

/** Uhrzeit in der Anzeige-Zeitzone als Minuten seit Mitternacht. */
export function minutesOfDay(date: Date): number {
  const [hours, minutes] = date
    .toLocaleTimeString("de-DE", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", hour12: false })
    .split(":")
    .map(Number);
  return (hours % 24) * 60 + minutes;
}

export function formatToday(): string {
  return new Date().toLocaleDateString("de-DE", {
    timeZone: TIME_ZONE,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export function formatBytes(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  const step = bytes < 1 ? 0 : Math.min(Math.floor(Math.log2(bytes) / 10), units.length - 1);
  return `${(bytes / 1024 ** step).toLocaleString("de-DE", { maximumFractionDigits: 1 })} ${units[step]}`;
}

/** Dauer in den zwei größten Einheiten, z. B. "3 Tage 4 Std." */
export function formatDuration(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "unter 1 Min.";
  const [days, hours, rest] = [Math.floor(minutes / 1440), Math.floor(minutes / 60) % 24, minutes % 60];
  if (days) return `${days} ${days === 1 ? "Tag" : "Tage"}${hours ? ` ${hours} Std.` : ""}`;
  return hours ? `${hours} Std.${rest ? ` ${rest} Min.` : ""}` : `${rest} Min.`;
}

export const MB = 1024 * 1024;

export function formatPercent(value: number): string {
  return `${value.toLocaleString("de-DE", { maximumFractionDigits: 1 })} %`;
}
