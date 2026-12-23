import {
  listAssignments,
  listPlugins,
  listServers,
  markChecked,
  markInstalled,
  setLatestVersion,
  type AssignmentRow,
  type PluginRow,
  type ServerRow,
} from "./db";
import { deployToServers, type JarPackage, type ServerResult } from "./deploy";
import { readPluginMeta } from "./jar";
import { notifyUpdates, type UpdateReport } from "./notify";
import { resolveLatest } from "./sources";
import { errorMessage } from "./util";

export interface UpdateSummary {
  checked: number;
  updated: string[];
  failed: string[];
  /** Neue Version gefunden, aber nicht ausgerollt (Auto-Update aus oder nach Rollback übersprungen). */
  available: string[];
  skipped?: boolean;
}

export interface UpdateOptions {
  /** Nur diese Plugins prüfen. */
  pluginIds?: number[];
  /** Auch ohne Auto-Update und nach einem Rollback ausrollen. Für den Button "Aktualisieren". */
  force?: boolean;
}

interface PendingUpdate {
  plugin: PluginRow;
  version: string;
  jar: JarPackage;
  servers: ServerRow[];
}

// Lock über globalThis, da Scheduler und Server Actions in getrennten Bundles laufen können
const globalForLock = globalThis as unknown as { pluginSyncUpdating?: boolean };

/** Entscheidet, auf welche zugeordneten Server die Version gehört. */
export function pendingServerIds(
  plugin: Pick<PluginRow, "auto_update">,
  assignments: AssignmentRow[],
  version: string,
  force = false,
): number[] {
  if (!plugin.auto_update && !force) return [];
  return assignments
    .filter((entry) => entry.installed_version !== version && (force || entry.skipped_version !== version))
    .map((entry) => entry.server_id);
}

/**
 * Prüft Plugins auf neue Releases und rollt sie aus.
 * Pro Server wird gesammelt deployt, damit jeder Server nur einmal neu startet.
 */
export async function runUpdateCheck(options: UpdateOptions = {}): Promise<UpdateSummary> {
  if (globalForLock.pluginSyncUpdating) return { checked: 0, updated: [], failed: [], available: [], skipped: true };
  globalForLock.pluginSyncUpdating = true;
  try {
    return await checkAndDeploy(options);
  } finally {
    globalForLock.pluginSyncUpdating = false;
  }
}

async function checkAndDeploy({ pluginIds, force = false }: UpdateOptions): Promise<UpdateSummary> {
  const [allPlugins, allServers, assignments] = await Promise.all([listPlugins(), listServers(), listAssignments()]);
  const plugins = pluginIds ? allPlugins.filter((plugin) => pluginIds.includes(plugin.id)) : allPlugins;

  const pending: PendingUpdate[] = [];
  const summary: UpdateSummary = { checked: plugins.length, updated: [], failed: [], available: [] };
  const report: UpdateReport = { updated: [], failures: [], results: [] };

  const fail = async (plugin: PluginRow, error: string) => {
    const name = plugin.name ?? plugin.ref;
    summary.failed.push(name);
    if (plugin.last_error !== error) report.failures.push({ name, error });
    await markChecked(plugin.id, error);
  };

  for (const plugin of plugins) {
    try {
      const release = await resolveLatest(plugin);
      await setLatestVersion(plugin.id, release.version);

      const own = assignments.filter((entry) => entry.plugin_id === plugin.id);
      const targetIds = pendingServerIds(plugin, own, release.version, force);
      const servers = allServers.filter((server) => targetIds.includes(server.id));
      if (!servers.length) {
        if (own.some((entry) => entry.installed_version !== release.version)) {
          summary.available.push(plugin.name ?? plugin.ref);
        }
        await markChecked(plugin.id, null);
        continue;
      }

      const data = await release.download();
      const meta = await readPluginMeta(data);
      if (!meta) throw new Error(`${release.fileName} enthält keine plugin.yml, paper-plugin.yml oder velocity-plugin.json`);

      const duplicate = pending.find(
        (other) =>
          other.jar.meta.name.toLowerCase() === meta.name.toLowerCase() &&
          other.servers.some((server) => servers.includes(server)),
      );
      if (duplicate) throw new Error(`${meta.name} kommt schon aus einer anderen Quelle (${duplicate.plugin.ref})`);

      pending.push({ plugin, version: release.version, jar: { meta, fileName: release.fileName, data }, servers });
    } catch (error) {
      await fail(plugin, errorMessage(error));
    }
  }

  const targets = allServers.filter((server) => pending.some((update) => update.servers.includes(server)));
  report.results = (
    await Promise.all(
      targets.map((server) =>
        deployToServers(
          [server],
          pending.filter((update) => update.servers.includes(server)).map((update) => update.jar),
          { restart: Boolean(server.auto_restart), trigger: force ? "manual" : "auto" },
        ),
      ),
    )
  ).flat();

  for (const { plugin, version, jar, servers } of pending) {
    const changed: string[] = [];
    const errors: string[] = [];
    for (const server of servers) {
      const outcome = outcomeFor(report.results, server.id, jar.meta.name);
      if (!outcome || outcome.status === "error") {
        errors.push(`${server.name}: ${outcome?.message ?? "kein Ergebnis"}`);
        continue;
      }
      // Pro Server gemerkt, damit ein einzelner fehlgeschlagener Server beim nächsten Check erneut drankommt
      await markInstalled(plugin.id, server.id, jar.meta.name, version);
      if (outcome.status === "success") changed.push(server.name);
    }

    if (changed.length) {
      summary.updated.push(jar.meta.name);
      report.updated.push({ name: jar.meta.name, from: plugin.current_version, to: version, servers: changed });
    }
    if (errors.length) await fail({ ...plugin, name: plugin.name ?? jar.meta.name }, errors.join("; "));
    else await markChecked(plugin.id, null);
  }

  await notifyUpdates(report);
  return summary;
}

function outcomeFor(results: ServerResult[], serverId: number, pluginName: string) {
  return results
    .find((result) => result.serverId === serverId)
    ?.outcomes.find((outcome) => outcome.plugin === pluginName);
}
