import type { AssignmentRow, PluginRow } from "./db";
import type { InstalledJar } from "./inventory";
import { concerns, type LoadError } from "./server-log";

export interface MonitoredPlugin {
  plugin: PluginRow;
  entry: AssignmentRow;
}

export type PluginState = "failed" | "duplicate" | "unreadable" | "update" | "current" | "unchecked" | "missing" | "unwatched";

export interface PluginInfo {
  key: string;
  name: string;
  /** null, solange es nur zugewiesen und noch nicht auf dem Server ist. */
  file: string | null;
  version: string | null;
  /** Die JAR nennt ihren Plugin-Namen. Nur dann lässt es sich gezielt entfernen. */
  identified: boolean;
  state: PluginState;
  /** Meldung aus dem Log oder die neue Version. */
  detail: string | null;
  watch: MonitoredPlugin | null;
}

/** Dringendes zuerst. */
const ORDER: PluginState[] = ["failed", "duplicate", "unreadable", "update", "missing", "unchecked", "current", "unwatched"];
const NEEDS_ATTENTION = new Set<PluginState>(["failed", "duplicate", "unreadable", "update"]);

export const needsAttention = (info: PluginInfo) => NEEDS_ATTENTION.has(info.state);

const same = (left: string | null | undefined, right: string | null | undefined) =>
  left != null && left.toLowerCase() === right?.toLowerCase();

/** Führt Plugin-Ordner, überwachte Quellen und Ladefehler zu einer Zeile je JAR zusammen. */
export function inspectPlugins(jars: InstalledJar[], monitored: MonitoredPlugin[], errors: LoadError[]): PluginInfo[] {
  const installed = jars.map((jar): PluginInfo => {
    const name = jar.meta?.name ?? jar.file.name;
    const watch = monitored.find(({ plugin }) => same(plugin.name, jar.meta?.name)) ?? null;
    const base = { key: jar.file.name, name, file: jar.file.name, version: jar.meta?.version ?? null, identified: jar.meta !== null, watch };
    const failure = errors.find((error) => concerns(error, { plugin_name: name, file_name: jar.file.name }));
    // Uhrzeit und Loglevel am Anfang helfen hier nicht weiter
    if (failure) return { ...base, state: "failed", detail: failure.line.replace(/^(\[[^\]]*\]:? ?)+/, "") };
    if (!jar.meta) return { ...base, state: "unreadable", detail: null };
    if (jars.filter((other) => same(other.meta?.name, name)).length > 1) return { ...base, state: "duplicate", detail: null };
    if (!watch) return { ...base, state: "unwatched", detail: null };
    const { latest_version } = watch.plugin;
    if (latest_version === null) return { ...base, state: "unchecked", detail: null };
    if (watch.entry.installed_version === latest_version) return { ...base, state: "current", detail: null };
    return { ...base, state: "update", detail: latest_version };
  });
  const missing = monitored
    .filter(({ plugin }) => !jars.some((jar) => same(jar.meta?.name, plugin.name)))
    .map((watch): PluginInfo => ({
      key: `plugin-${watch.plugin.id}`,
      name: watch.plugin.name ?? watch.plugin.ref,
      file: null,
      version: null,
      identified: false,
      state: "missing",
      detail: null,
      watch,
    }));
  return [...installed, ...missing].sort(
    (a, b) =>
      Number(needsAttention(b)) - Number(needsAttention(a)) ||
      (needsAttention(a) ? ORDER.indexOf(a.state) - ORDER.indexOf(b.state) : 0) ||
      a.name.localeCompare(b.name, "de"),
  );
}
