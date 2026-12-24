import JSZip from "jszip";
import YAML from "yaml";

export type Platform = "paper" | "velocity";

export interface PluginMeta {
  /** Eindeutiger Plugin-Name aus der Beschreibungsdatei, dient zum Abgleich alter Versionen. */
  name: string;
  version: string | null;
  kind: "paper" | "bukkit" | "velocity";
  /** Pflicht-Abhängigkeiten je Plattform. Fehlt eine Plattform, läuft das Plugin dort nicht. */
  requires?: Partial<Record<Platform, string[]>>;
  /** Weitere Namen, unter denen andere Plugins dieses finden. */
  provides?: string[];
  /** Älteste Minecraft-Version, auf der Paper das Plugin noch lädt. */
  apiVersion?: string;
}

const YAML_DESCRIPTORS = [
  ["paper-plugin.yml", "paper"],
  ["plugin.yml", "bukkit"],
] as const;

type Doc = Record<string, unknown>;

/** Liest die Beschreibung einer Plugin-JAR, auf dem Server und im Browser. Gibt null zurück, wenn es keine gibt. */
export async function readPluginMeta(data: Uint8Array | ArrayBuffer): Promise<PluginMeta | null> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(data);
  } catch {
    return null;
  }

  const velocity = await readVelocity(zip);
  for (const [file, kind] of YAML_DESCRIPTORS) {
    const entry = zip.file(file);
    if (!entry) continue;
    try {
      const source = await entry.async("string");
      const doc = YAML.parse(source) as Doc | null;
      if (!doc?.name) continue;
      const provides = [...strings(doc.provides), ...(velocity ? [velocity.id] : [])];
      // Als Zahl gelesen würde aus 1.20 eine 1.2
      const apiVersion = (YAML.parse(source, { schema: "failsafe" }) as Doc)["api-version"];
      return {
        name: String(doc.name),
        version: doc.version != null ? String(doc.version) : null,
        kind,
        requires: {
          paper: kind === "paper" ? paperDependencies(doc.dependencies) : strings(doc.depend),
          ...(velocity && { velocity: velocity.requires }),
        },
        ...(provides.length > 0 && { provides }),
        ...(typeof apiVersion === "string" && { apiVersion }),
      };
    } catch {
      // defekte Datei, nächste Beschreibung versuchen
    }
  }
  return velocity && { name: velocity.id, version: velocity.version, kind: "velocity", requires: { velocity: velocity.requires } };
}

async function readVelocity(zip: JSZip): Promise<{ id: string; version: string | null; requires: string[] } | null> {
  const entry = zip.file("velocity-plugin.json");
  if (!entry) return null;
  try {
    const json = JSON.parse(await entry.async("string")) as { id?: string; version?: string; dependencies?: unknown };
    if (!json.id) return null;
    const requires = (Array.isArray(json.dependencies) ? (json.dependencies as Doc[]) : [])
      .filter((entry) => entry?.id && !entry.optional)
      .map((entry) => String(entry.id));
    return { id: json.id, version: json.version ?? null, requires };
  } catch {
    return null;
  }
}

const strings = (value: unknown): string[] =>
  (Array.isArray(value) ? value : typeof value === "string" ? [value] : []).filter((entry) => typeof entry === "string");

/** Abhängigkeiten in paper-plugin.yml sind Pflicht, solange dort nicht required: false steht. */
function paperDependencies(value: unknown): string[] {
  if (typeof value !== "object" || value === null) return [];
  const { server, bootstrap } = value as { server?: unknown; bootstrap?: unknown };
  const names = [bootstrap, server].flatMap((group) =>
    typeof group === "object" && group !== null
      ? Object.entries(group as Record<string, Doc | null>).filter(([, options]) => options?.required !== false).map(([name]) => name)
      : [],
  );
  return [...new Set(names)];
}
