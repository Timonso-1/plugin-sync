import { fetchOk, USER_AGENT } from "../../lib/sources";
import { errorMessage, splitList } from "../../lib/util";
import { MAX_SERVERS, missingSettings, type FileTemplate, type Player, type PrServerConfig, type RepoConfig } from "./config";

type Result<T> = { value: T } | { error: string };

const lines = (text: string) =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

/** Eine Zeile pro Repo: owner/repo ; Artefakt-Regex ; JAR-Regex ; Abhängigkeiten */
export function parseRepos(text: string): Result<RepoConfig[]> {
  const repos: RepoConfig[] = [];
  for (const line of lines(text)) {
    const [repo, artifact = "", jar = "", dependencies = ""] = line.split(";").map((part) => part.trim());
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return { error: `Repository "${repo}" ist nicht im Format owner/repo` };
    for (const pattern of [artifact, jar]) {
      try {
        new RegExp(pattern);
      } catch (error) {
        return { error: `${repo}: ${errorMessage(error)}` };
      }
    }
    if (repos.some((entry) => entry.repo.toLowerCase() === repo.toLowerCase())) return { error: `${repo} ist doppelt` };
    repos.push({ repo, artifact, jar, dependencies: splitList(dependencies) });
  }
  return { value: repos };
}

export const formatRepos = (repos: RepoConfig[]) =>
  repos
    .map(({ repo, artifact, jar, dependencies }) =>
      [repo, artifact, jar, dependencies.join(", ")].join(" ; ").replace(/( ; )+$/, ""),
    )
    .join("\n");

export function parseEnvironment(text: string): Result<Record<string, string>> {
  const values: Record<string, string> = {};
  for (const line of lines(text)) {
    const match = line.match(/^([A-Z][A-Z0-9_]*)=(.*)$/);
    if (!match) return { error: `Egg-Variable "${line.slice(0, 40)}" ist nicht im Format NAME=Wert` };
    values[match[1]] = match[2];
  }
  return { value: values };
}

/** Dateien beginnen jeweils mit einer Zeile "=== /pfad/zur/datei". */
export function parseFiles(text: string): Result<FileTemplate[]> {
  if (!text.trim()) return { value: [] };
  const files: FileTemplate[] = [];
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    const path = line.match(/^=== (.+)$/)?.[1].trim();
    if (path) {
      if (!/^\/[\w./ -]+$/.test(path) || path.split("/").includes("..")) return { error: `Ungültiger Pfad ${path}` };
      files.push({ path, content: "" });
    } else if (files.length) files[files.length - 1].content += `${line}\n`;
    else if (line.trim()) return { error: 'Zusätzliche Dateien müssen mit "=== /pfad" beginnen' };
  }
  return { value: files };
}

export const formatFiles = (files: FileTemplate[]) =>
  files.map((file) => `=== ${file.path}\n${file.content.replace(/\n+$/, "")}`).join("\n");

const dashed = (id: string) => id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");

/** Sucht die UUIDs neuer Namen bei Mojang. Bekannte bleiben, damit Speichern auch ohne Mojang klappt. */
export async function resolvePlayers(names: string[], known: Player[]): Promise<Player[]> {
  const players: Player[] = [];
  for (const name of new Set(names)) {
    const existing = known.find((player) => player.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      players.push(existing);
      continue;
    }
    if (!/^\w{2,16}$/.test(name)) throw new Error(`"${name}" ist kein gültiger Minecraft-Name`);
    let profile: { id?: string; name?: string } | null = null;
    try {
      const response = await fetchOk(`https://api.mojang.com/users/profiles/minecraft/${name}`, {
        headers: { "User-Agent": USER_AGENT },
      });
      profile = response.status === 204 ? null : ((await response.json()) as { id?: string; name?: string });
    } catch (error) {
      if (!errorMessage(error).startsWith("404")) throw error;
    }
    if (!profile?.id || !/^[0-9a-f]{32}$/i.test(profile.id)) throw new Error(`Spieler "${name}" gibt es nicht`);
    players.push({ name: profile.name ?? name, uuid: dashed(profile.id.toLowerCase()) });
  }
  return players;
}

export async function parsePrForm(form: FormData, current: PrServerConfig): Promise<Result<PrServerConfig>> {
  const text = (key: string) => String(form.get(key) ?? "").trim();
  const on = (key: string) => form.get(key) === "on";
  const problems: string[] = [];
  const number = (key: string, label: string, min: number, max: number) => {
    const value = Number(text(key) || 0);
    if (!Number.isInteger(value) || value < min || value > max) problems.push(`${label} muss zwischen ${min} und ${max} liegen`);
    return value;
  };

  const repos = parseRepos(text("repos"));
  const environment = parseEnvironment(text("environment"));
  const files = parseFiles(String(form.get("files") ?? ""));
  for (const part of [repos, environment, files]) if ("error" in part) return part;

  const config: PrServerConfig = {
    enabled: on("enabled"),
    repos: (repos as { value: RepoConfig[] }).value,
    allowedAuthors: splitList(text("allowed_authors")),
    players: [],
    opPlayers: on("op_players"),
    nodeId: number("node_id", "Node-ID", 0, 1_000_000),
    eggId: number("egg_id", "Egg-ID", 0, 1_000_000),
    environment: (environment as { value: Record<string, string> }).value,
    portFrom: number("port_from", "Port von", 1024, 65_535),
    portTo: number("port_to", "Port bis", 1024, 65_535),
    host: text("host"),
    memoryMb: number("memory_mb", "RAM", 512, 8192),
    diskMb: number("disk_mb", "Speicherplatz", 1024, 51_200),
    cpuPercent: number("cpu_percent", "CPU", 50, 800),
    maxServers: number("max_servers", "Anzahl", 1, MAX_SERVERS),
    expiryHours: number("expiry_hours", "Ablaufzeit", 1, 168),
    databaseHostId: number("database_host_id", "Datenbank-Host", 0, 1_000_000),
    files: (files as { value: FileTemplate[] }).value,
    acceptEula: on("accept_eula"),
  };
  if (config.portFrom > config.portTo) problems.push("Port von liegt über Port bis");
  if (config.host && !/^[\w.-]{1,200}$/.test(config.host)) problems.push("Adresse ohne Port angeben");
  if (!config.databaseHostId && config.files.some((file) => /\{\{DB_/.test(file.content))) {
    problems.push("Die zusätzlichen Dateien nutzen eine Testdatenbank, es ist aber kein Datenbank-Host eingetragen");
  }
  if (problems.length) return { error: problems.join(". ") };

  try {
    config.players = await resolvePlayers(splitList(text("players")), current.players);
  } catch (error) {
    return { error: errorMessage(error) };
  }
  const missing = config.enabled ? missingSettings(config) : [];
  if (missing.length) return { error: `Zum Einschalten fehlt: ${missing.join(", ")}` };
  return { value: config };
}
