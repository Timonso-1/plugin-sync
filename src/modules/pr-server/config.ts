export interface RepoConfig {
  /** owner/repo */
  repo: string;
  /** Regex für den Namen des Actions-Artefakts, leer bedeutet jedes. */
  artifact: string;
  /** Regex für die JAR im Artefakt, leer bedeutet jede Plugin-JAR ohne -sources und -javadoc. */
  jar: string;
  /** Modrinth-Slugs von Plugins, die das Plugin braucht. */
  dependencies: string[];
}

export interface Player {
  name: string;
  uuid: string;
}

/** Zusätzliche Datei auf dem Testserver. Platzhalter: {{DB_HOST}}, {{DB_PORT}}, {{DB_NAME}}, {{DB_USER}}, {{DB_PASSWORD}} */
export interface FileTemplate {
  path: string;
  content: string;
}

export interface PrServerConfig {
  enabled: boolean;
  repos: RepoConfig[];
  /** GitHub-Logins, deren PRs einen Server bekommen. */
  allowedAuthors: string[];
  players: Player[];
  /** Spieler der Whitelist bekommen OP. */
  opPlayers: boolean;
  nodeId: number;
  eggId: number;
  /** Variablen des Eggs, die vom Standard abweichen. */
  environment: Record<string, string>;
  portFrom: number;
  portTo: number;
  /** Adresse für Spieler ohne Port, leer nimmt die aus Pelican. */
  host: string;
  memoryMb: number;
  diskMb: number;
  cpuPercent: number;
  maxServers: number;
  expiryHours: number;
  /** ID des Datenbank-Hosts in Pelican, 0 legt keine Datenbank an. */
  databaseHostId: number;
  files: FileTemplate[];
  acceptEula: boolean;
}

export const MAX_SERVERS = 2;

export const DEFAULT_PR_CONFIG: PrServerConfig = {
  enabled: false,
  repos: [],
  allowedAuthors: [],
  players: [],
  opPlayers: false,
  nodeId: 0,
  eggId: 0,
  environment: {},
  portFrom: 25600,
  portTo: 25620,
  host: "",
  memoryMb: 2048,
  diskMb: 5120,
  cpuPercent: 200,
  maxServers: MAX_SERVERS,
  expiryHours: 24,
  databaseHostId: 0,
  files: [],
  acceptEula: false,
};

/** Was noch fehlt, damit das Modul arbeiten kann. */
export function missingSettings(config: PrServerConfig): string[] {
  const missing: string[] = [];
  if (!config.repos.length) missing.push("mindestens ein Repository");
  if (!config.allowedAuthors.length) missing.push("freigegebene GitHub-Accounts");
  if (!config.players.length) missing.push("Spieler für die Whitelist");
  if (!config.nodeId) missing.push("Node-ID");
  if (!config.eggId) missing.push("Egg-ID");
  if (!config.acceptEula) missing.push("Zustimmung zur Minecraft-EULA");
  return missing;
}
