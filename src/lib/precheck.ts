import type { InstalledJar } from "./inventory";
import type { Platform, PluginMeta } from "./jar";

/** Was das Panel über eine JAR wissen muss, bevor sie hochgeladen wird. */
export interface JarSummary {
  meta: PluginMeta;
  fileName: string;
  size: number;
  /** Fehlt, wenn der Browser nicht hashen kann (Seite ohne https). */
  sha512?: string;
}

export interface PreviewItem {
  plugin: string;
  /** Bisherige Versionen auf dem Server, leer bei einem neuen Plugin. */
  from: string[];
  to: string | null;
  /** Genau diese Version liegt schon dort und wird übersprungen. */
  same: boolean;
  warnings: string[];
}

export interface ServerPreview {
  serverId: number;
  items: PreviewItem[];
  /** Fehlt, wenn sich Plattform und Minecraft-Version nicht ermitteln ließen. */
  software: string | null;
  error?: string;
}

const PAPER = /^(?:Paper|Purpur|Folia|Pufferfish|Leaf|Spigot|CraftBukkit)\b\D*(\d+(?:\.\d+)+)?/i;

/** Liest Plattform und Minecraft-Version aus einem Namen wie "Paper 1.21.10". Unbekanntes ergibt null. */
export function parseSoftware(label: string | null): { platform: Platform; minecraft: string | null } | null {
  if (!label) return null;
  if (/^Velocity\b/i.test(label)) return { platform: "velocity", minecraft: null };
  const match = label.match(PAPER);
  return match && { platform: "paper", minecraft: match[1] ?? null };
}

/** Vergleicht Versionen wie 1.21 und 1.21.10 Zahl für Zahl. */
export function isNewer(version: string, than: string): boolean {
  const [left, right] = [version, than].map((value) => value.split(".").map(Number));
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (Number.isNaN(difference)) return false;
    if (difference !== 0) return difference > 0;
  }
  return false;
}

const lower = (value: string) => value.toLowerCase();
const namesOf = (meta: PluginMeta) => [meta.name, ...(meta.provides ?? [])].map(lower);

/** Sagt voraus, was ein Upload auf einem Server ändert und was danach vermutlich nicht lädt. */
export function previewUpload(jars: JarSummary[], installed: InstalledJar[], softwareLabel: string | null): PreviewItem[] {
  const software = parseSoftware(softwareLabel);
  const available = new Set([...installed.flatMap(({ meta }) => (meta ? namesOf(meta) : [])), ...jars.flatMap(({ meta }) => namesOf(meta))]);

  return jars.map(({ meta, fileName, size, sha512 }) => {
    const old = installed.filter((entry) => entry.meta && lower(entry.meta.name) === lower(meta.name));
    const warnings: string[] = [];

    const platforms = Object.keys(meta.requires ?? {}) as Platform[];
    const platform = software?.platform ?? (platforms.length === 1 ? platforms[0] : undefined);
    if (platform && !platforms.includes(platform)) {
      warnings.push(platform === "velocity" ? "Ist für Paper, hier läuft Velocity" : "Ist für Velocity, hier läuft Paper");
    } else {
      const missing = (platform ? (meta.requires?.[platform] ?? []) : []).filter((name) => !available.has(lower(name)));
      if (missing.length) warnings.push(`Braucht ${missing.join(", ")}, liegt aber nicht auf dem Server`);
      if (meta.apiVersion && software?.minecraft && isNewer(meta.apiVersion, software.minecraft)) {
        warnings.push(`Braucht mindestens Minecraft ${meta.apiVersion}, hier läuft ${software.minecraft}`);
      }
    }
    const occupied = installed.find((entry) => !old.includes(entry) && entry.file.name === fileName);
    if (occupied) warnings.push(`Der Dateiname ${fileName} gehört dort schon zu ${occupied.meta?.name ?? "einer anderen JAR"}, wird nicht installiert`);

    return {
      plugin: meta.name,
      from: old.map((entry) => entry.meta?.version ?? "unbekannt"),
      to: meta.version,
      same:
        old.length === 1 &&
        old[0].meta?.version === meta.version &&
        old[0].file.size === size &&
        (sha512 === undefined || old[0].sha512 === sha512),
      warnings,
    };
  });
}

const MAX_JARS = 100;
const MAX_NAMES = 100;
const isSha512 = (value: unknown) => typeof value === "string" && /^[0-9a-f]{128}$/.test(value);
const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 255;
const isNames = (value: unknown): value is string[] => Array.isArray(value) && value.length <= MAX_NAMES && value.every(isText);

/** Die Angaben kommen aus dem Browser und können beliebig aussehen. */
export function isJarSummaries(value: unknown): value is JarSummary[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_JARS) return false;
  return value.every((entry: JarSummary | null) => {
    const meta = entry?.meta;
    return (
      isText(entry?.fileName) &&
      typeof entry.size === "number" &&
      (entry.sha512 === undefined || isSha512(entry.sha512)) &&
      isText(meta?.name) &&
      (meta.version === null || isText(meta.version)) &&
      (meta.apiVersion === undefined || isText(meta.apiVersion)) &&
      (meta.provides === undefined || isNames(meta.provides)) &&
      typeof meta.requires === "object" &&
      meta.requires !== null &&
      Object.entries(meta.requires).every(([key, names]) => (key === "paper" || key === "velocity") && isNames(names))
    );
  });
}
