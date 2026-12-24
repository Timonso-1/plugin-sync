import { PelicanError, pelicanRequest } from "../../lib/pelican";
import type { PrServerConfig } from "./config";
import type { PanelServerIdentity } from "./policy";

/** Aufrufe der Application-API. Nur dieses Modul braucht PELICAN_APPLICATION_KEY. */
const app = async <T>(path: string, method = "GET", body?: unknown): Promise<T> => {
  const response = await pelicanRequest("application", path, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return (response.status === 204 ? null : await response.json()) as T;
};

interface Item<T> {
  attributes: T;
}

/** null nur, wenn es den Server nachweislich nicht gibt. Andere Fehler werden geworfen. */
async function orMissing<T>(request: Promise<Item<T>>): Promise<T | null> {
  try {
    return (await request).attributes;
  } catch (error) {
    if (error instanceof PelicanError && error.status === 404) return null;
    throw error;
  }
}

export const getPanelServer = (id: number) => orMissing(app<Item<PanelServerIdentity>>(`/servers/${id}`));
export const findPanelServer = (externalId: string) =>
  orMissing(app<Item<PanelServerIdentity>>(`/servers/external/${encodeURIComponent(externalId)}`));

/** Der Server muss dem Konto des Client-Keys gehören, sonst kann PluginSync keine Dateien hochladen. */
async function clientUserId(): Promise<number> {
  const account = (await (await pelicanRequest("client", "/account")).json()) as Item<{ uuid: string }>;
  const users = await app<{ data: Item<{ id: number; uuid: string }>[] }>(
    `/users?filter[uuid]=${encodeURIComponent(account.attributes.uuid)}`,
  );
  const user = users.data.find((entry) => entry.attributes.uuid === account.attributes.uuid);
  if (!user) throw new Error("Konto des Client-Keys nicht gefunden");
  return user.attributes.id;
}

async function eggDefaults(eggId: number): Promise<Record<string, string>> {
  const egg = await app<
    Item<{
      relationships?: { variables?: { data: Item<{ env_variable: string; default_value: string | null }>[] } };
    }>
  >(`/eggs/${eggId}?include=variables`);
  const variables = egg.attributes.relationships?.variables?.data ?? [];
  return Object.fromEntries(variables.map(({ attributes }) => [attributes.env_variable, attributes.default_value ?? ""]));
}

async function freeAllocation(config: PrServerConfig): Promise<number> {
  for (let page = 1, pages = 1; page <= pages; page++) {
    const result = await app<{
      data: Item<{ id: number; port: number; assigned: boolean }>[];
      meta: { pagination: { total_pages: number } };
    }>(`/nodes/${config.nodeId}/allocations?per_page=100&page=${page}`);
    pages = result.meta.pagination.total_pages;
    const free = result.data
      .map(({ attributes }) => attributes)
      .find((entry) => !entry.assigned && entry.port >= config.portFrom && entry.port <= config.portTo);
    if (free) return free.id;
  }
  throw new Error(`Keine freie Allocation zwischen Port ${config.portFrom} und ${config.portTo} auf dem Node`);
}

export async function createPanelServer(config: PrServerConfig, name: string, externalId: string): Promise<PanelServerIdentity> {
  const [user, defaults, allocation] = await Promise.all([
    clientUserId(),
    eggDefaults(config.eggId),
    freeAllocation(config),
  ]);
  const server = await app<Item<PanelServerIdentity>>("/servers", "POST", {
    external_id: externalId,
    name: name.slice(0, 190),
    description: "Von PluginSync für einen Pull Request angelegt. Wird automatisch gelöscht.",
    user,
    egg: config.eggId,
    environment: { ...defaults, ...config.environment },
    limits: { memory: config.memoryMb, swap: 0, disk: config.diskMb, io: 500, cpu: config.cpuPercent },
    feature_limits: { databases: config.databaseHostId ? 1 : 0, allocations: 0, backups: 0 },
    allocation: { default: allocation },
    start_on_completion: false,
  });
  return server.attributes;
}

export async function deletePanelServer(id: number): Promise<void> {
  await app(`/servers/${id}`, "DELETE");
}

export interface Database {
  host: string;
  port: number;
  name: string;
  user: string;
  password: string;
}

/** Legt die Testdatenbank an oder nimmt die vorhandene dieses Servers. */
export async function ensureDatabase(panelId: number, identifier: string, hostId: number): Promise<Database> {
  const existing = await app<{ data: unknown[] }>(`/servers/${panelId}/databases`);
  if (!existing.data.length) {
    await app(`/servers/${panelId}/databases`, "POST", { database: "test", remote: "%", host: hostId });
  }
  const list = (await (await pelicanRequest("client", `/servers/${identifier}/databases?include=password`)).json()) as {
    data: Item<{
      host: { address: string; port: number };
      name: string;
      username: string;
      relationships?: { password?: { attributes: { password?: string } | null } };
    }>[];
  };
  const database = list.data[0]?.attributes;
  const password = database?.relationships?.password?.attributes?.password;
  if (!database || !password) throw new Error("Zugangsdaten der Testdatenbank nicht lesbar");
  return { host: database.host.address, port: database.host.port, name: database.name, user: database.username, password };
}
