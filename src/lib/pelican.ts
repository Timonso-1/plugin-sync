/**
 * Minimaler Client für die Pelican Client-API (Pterodactyl-kompatibel).
 * Benötigt einen Client-API-Key, keinen Application-Key.
 */

export interface PelicanFile {
  name: string;
  size: number;
  is_file: boolean;
  modified_at: string;
}

export interface PelicanServer {
  identifier: string;
  name: string;
}

export type PowerSignal = "start" | "stop" | "restart" | "kill";

const enc = encodeURIComponent;

const API_TIMEOUT_MS = 30_000;
/** Übertragungen dürfen länger dauern, sollen aber nicht ewig hängen. */
const TRANSFER_TIMEOUT_MS = 5 * 60_000;

function causeOf(error: unknown): string {
  if (error instanceof Error && error.name === "TimeoutError") return " (Zeitüberschreitung)";
  return error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : "";
}

type Scope = "client" | "application";

function config(scope: Scope) {
  const url = process.env.PELICAN_URL;
  const variable = scope === "client" ? "PELICAN_API_KEY" : "PELICAN_APPLICATION_KEY";
  const key = process.env[variable];
  if (!url || !key) throw new Error(`PELICAN_URL oder ${variable} ist nicht gesetzt`);
  return { base: `${url.replace(/\/+$/, "")}/api/${scope}`, key };
}

/** Trägt den HTTP-Status, damit Aufrufer "gibt es nicht" von echten Fehlern unterscheiden können. */
export class PelicanError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const api = (path: string, init?: RequestInit) => pelicanRequest("client", path, init);

/** Einziger Zugang zum Panel, auch für die Module. */
export async function pelicanRequest(scope: Scope, path: string, init: RequestInit = {}): Promise<Response> {
  const { base, key } = config(scope);
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${key}`);
  headers.set("Accept", "application/json");
  if (typeof init.body === "string" && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");

  let response: Response;
  try {
    response = await fetch(`${base}${path}`, {
      ...init,
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(`Pelican unter ${process.env.PELICAN_URL} nicht erreichbar${causeOf(error)}`);
  }
  if (response.status === 401) {
    throw new PelicanError(
      scope === "client"
        ? "Pelican lehnt den API-Key ab (401). Client-Key aus dem Kontobereich verwenden."
        : "Pelican lehnt PELICAN_APPLICATION_KEY ab (401)",
      401,
    );
  }
  if (response.status === 403) {
    throw new PelicanError(`Dem API-Key fehlt eine Berechtigung (403): ${init.method ?? "GET"} ${path.split("?")[0]}`, 403);
  }
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new PelicanError(
      `Pelican ${init.method ?? "GET"} ${path} -> ${response.status} ${body.slice(0, 300)}`,
      response.status,
    );
  }
  return response;
}

/** Signierte URLs zeigen direkt auf Wings, nicht auf das Panel. */
async function wingsFetch(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS) });
  } catch (error) {
    throw new Error(`Wings-Node unter ${new URL(url).host} nicht erreichbar${causeOf(error)}`);
  }
}

async function signedUrl(path: string): Promise<string> {
  const json = (await (await api(path)).json()) as { attributes: { url: string } };
  return json.attributes.url;
}

export async function listPelicanServers(): Promise<PelicanServer[]> {
  const json = (await (await api("")).json()) as { data: { attributes: PelicanServer }[] };
  return json.data.map(({ attributes }) => ({ identifier: attributes.identifier, name: attributes.name }));
}

export async function listFiles(server: string, directory: string): Promise<PelicanFile[]> {
  const json = (await (await api(`/servers/${server}/files/list?directory=${enc(directory)}`)).json()) as {
    data: { attributes: PelicanFile }[];
  };
  return json.data.map(({ attributes }) => attributes);
}

export async function downloadFile(server: string, file: string): Promise<Buffer> {
  const url = await signedUrl(`/servers/${server}/files/download?file=${enc(file)}`);
  const response = await wingsFetch(url);
  if (!response.ok) throw new Error(`Download ${file} -> ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

export async function uploadFile(server: string, directory: string, fileName: string, data: Buffer): Promise<void> {
  const url = await signedUrl(`/servers/${server}/files/upload`);
  const form = new FormData();
  form.append("files", new Blob([new Uint8Array(data)]), fileName);

  const separator = url.includes("?") ? "&" : "?";
  const response = await wingsFetch(`${url}${separator}directory=${enc(directory)}`, { method: "POST", body: form });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Upload ${fileName} -> ${response.status} ${body.slice(0, 300)}`);
  }
}

export async function deleteFiles(server: string, root: string, files: string[]): Promise<void> {
  await api(`/servers/${server}/files/delete`, { method: "POST", body: JSON.stringify({ root, files }) });
}

/**
 * Verschiebt Dateien, auch über Ordner hinweg. Wings legt fehlende Zielordner an und meldet
 * eine fehlende Quelldatei nicht als Fehler, das Ergebnis muss also über listFiles geprüft werden.
 */
export async function moveFiles(server: string, files: { from: string; to: string }[]): Promise<void> {
  await api(`/servers/${server}/files/rename`, { method: "PUT", body: JSON.stringify({ root: "/", files }) });
}

export type ServerState = "running" | "starting" | "stopping" | "offline" | (string & {});

export interface ServerStatus {
  state: ServerState;
  /** Laufzeit des Containers in Millisekunden, 0 wenn er nicht läuft. */
  uptime: number;
  memoryBytes: number;
  /** 100 ist ein voll ausgelasteter Kern. */
  cpuPercent: number;
  diskBytes: number;
}

export async function serverStatus(server: string): Promise<ServerStatus> {
  const json = (await (await api(`/servers/${server}/resources`)).json()) as {
    attributes: { current_state: string; resources?: Partial<Record<"uptime" | "memory_bytes" | "cpu_absolute" | "disk_bytes", number>> };
  };
  const { current_state, resources = {} } = json.attributes;
  return {
    state: current_state,
    uptime: Number(resources.uptime ?? 0),
    memoryBytes: Number(resources.memory_bytes ?? 0),
    cpuPercent: Number(resources.cpu_absolute ?? 0),
    diskBytes: Number(resources.disk_bytes ?? 0),
  };
}

export async function createFolder(server: string, root: string, name: string): Promise<void> {
  await api(`/servers/${server}/files/create-folder`, { method: "POST", body: JSON.stringify({ root, name }) });
}

export async function writeFile(server: string, file: string, content: string): Promise<void> {
  await api(`/servers/${server}/files/write?file=${enc(file)}`, {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: content,
  });
}

/** Schickt einen Befehl an die Konsole. Pelican antwortet mit 502, wenn der Server nicht läuft. */
export async function sendCommand(server: string, command: string): Promise<void> {
  await api(`/servers/${server}/command`, { method: "POST", body: JSON.stringify({ command }) });
}

/** Adresse der Konsole auf dem Node und ein Token dafür, gültig für zehn Minuten. */
export async function consoleAccess(server: string): Promise<{ token: string; socket: string }> {
  return ((await (await api(`/servers/${server}/websocket`)).json()) as { data: { token: string; socket: string } }).data;
}

export interface Address {
  host: string;
  port: number;
}

export interface ServerDetails {
  /** null, sobald der Server fertig eingerichtet und benutzbar ist. */
  status: string | null;
  installing: boolean;
  address: Address | null;
  node: string | null;
  dockerImage: string | null;
  /** 0 bedeutet unbegrenzt. */
  limits: { memoryMb: number; diskMb: number; cpuPercent: number };
}

export async function serverDetails(server: string): Promise<ServerDetails> {
  const json = (await (await api(`/servers/${server}`)).json()) as {
    attributes: {
      status: string | null;
      is_installing: boolean;
      node?: string | null;
      docker_image?: string | null;
      limits?: { memory?: number; disk?: number; cpu?: number };
      relationships?: {
        allocations?: { data: { attributes: { ip: string; ip_alias: string | null; port: number; is_default: boolean } }[] };
      };
    };
  };
  const allocations = json.attributes.relationships?.allocations?.data.map(({ attributes }) => attributes) ?? [];
  const main = allocations.find((entry) => entry.is_default) ?? allocations[0];
  return {
    status: json.attributes.status,
    installing: json.attributes.is_installing,
    address: main ? { host: main.ip_alias || main.ip, port: main.port } : null,
    node: json.attributes.node ?? null,
    dockerImage: json.attributes.docker_image ?? null,
    limits: {
      memoryMb: Number(json.attributes.limits?.memory ?? 0),
      diskMb: Number(json.attributes.limits?.disk ?? 0),
      cpuPercent: Number(json.attributes.limits?.cpu ?? 0),
    },
  };
}

// --- Backups des Panels ---

export interface PanelBackup {
  uuid: string;
  is_successful: boolean;
  completed_at: string | null;
}

export async function createPanelBackup(server: string, name: string): Promise<PanelBackup> {
  const response = await api(`/servers/${server}/backups`, { method: "POST", body: JSON.stringify({ name }) });
  return ((await response.json()) as { attributes: PanelBackup }).attributes;
}

export async function getPanelBackup(server: string, uuid: string): Promise<PanelBackup> {
  return ((await (await api(`/servers/${server}/backups/${uuid}`)).json()) as { attributes: PanelBackup }).attributes;
}

export async function deletePanelBackup(server: string, uuid: string): Promise<void> {
  await api(`/servers/${server}/backups/${uuid}`, { method: "DELETE" });
}

/** Löscht vorher alle Dateien des Servers. Der Server muss dafür gestoppt sein, Wings prüft das nicht selbst. */
export async function restorePanelBackup(server: string, uuid: string): Promise<void> {
  await api(`/servers/${server}/backups/${uuid}/restore`, { method: "POST", body: JSON.stringify({ truncate: true }) });
}

export async function power(server: string, signal: PowerSignal): Promise<void> {
  await api(`/servers/${server}/power`, { method: "POST", body: JSON.stringify({ signal }) });
}
