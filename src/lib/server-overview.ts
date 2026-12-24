import { getSoftware } from "@/modules/server-updater/store";
import type { ServerRow } from "./db";
import { downloadFile, listFiles, serverDetails, serverStatus, type ServerDetails, type ServerStatus } from "./pelican";
import { ping, pingAddress, type PingResult } from "./players";

export interface SoftwareVersion {
  /** Anzeigename, z. B. "Paper 1.21.10". */
  label: string;
  build: number | null;
}

export interface ServerOverview {
  status: ServerStatus | null;
  details: ServerDetails | null;
  ping: PingResult | null;
  software: SoftwareVersion | null;
}

const PING_TIMEOUT_MS = 2_500;
const VERSION_FILE = "version_history.json";

/** Sammelt alles, was Pelican und der Server selbst verraten. Fällt eine Quelle aus, fehlt nur ihr Teil. */
export async function loadOverview(server: ServerRow): Promise<ServerOverview> {
  const [status, details] = await Promise.all([
    serverStatus(server.pelican_id).catch(() => null),
    serverDetails(server.pelican_id).catch(() => null),
  ]);
  const address = pingAddress(server, { address: details?.address ?? null });
  const [answer, known] = await Promise.all([
    status?.state === "running" && address ? ping(address, PING_TIMEOUT_MS).catch(() => null) : null,
    knownSoftware(server),
  ]);
  return { status, details, ping: answer, software: known ?? (answer?.version ? { label: answer.version, build: null } : null) };
}

async function knownSoftware(server: ServerRow): Promise<SoftwareVersion | null> {
  // Am genauesten ist der Server-Updater, er erkennt den Build an der Prüfsumme der JAR
  const row = await getSoftware(server.id);
  if (row?.version) return { label: `${row.project === "paper" ? "Paper" : "Velocity"} ${row.version}`, build: row.build };
  try {
    // Erst nachsehen, damit ein Velocity ohne diese Datei keinen Fehler im Panel auslöst
    const files = await listFiles(server.pelican_id, "/");
    if (!files.some((file) => file.is_file && file.name === VERSION_FILE)) return null;
    const found = parseVersionHistory((await downloadFile(server.pelican_id, `/${VERSION_FILE}`)).toString("utf8"));
    return found && { label: `Paper ${found.version}`, build: found.build };
  } catch {
    return null;
  }
}

/** Paper schreibt seine Version bei jedem Start in version_history.json, sie ist also auch offline bekannt. */
export function parseVersionHistory(json: string): { version: string; build: number | null } | null {
  let current: unknown;
  try {
    current = (JSON.parse(json) as { currentVersion?: unknown } | null)?.currentVersion;
  } catch {
    return null;
  }
  if (typeof current !== "string") return null;
  const version = current.match(/\(MC: ([^)]+)\)/)?.[1];
  if (!version) return null;
  const build = current.match(/^(?:git-Paper-|\S+?-)(\d+)\b/)?.[1];
  return { version, build: build ? Number(build) : null };
}

export function javaVersion(image: string | null): string | null {
  const version = image?.match(/java[_-]?(\d+)/i)?.[1];
  return version ? `Java ${version}` : null;
}
