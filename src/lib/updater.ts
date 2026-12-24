import {
  listAssignments,
  listPlugins,
  listServers,
  listStartChecks,
  markChecked,
  markInstalled,
  setLatestRelease,
  type PluginRow,
  type ServerRow,
} from "./db";
import { deployToServers, isStartCheckRunning, type JarPackage, type ServerResult } from "./deploy";
import { readPluginMeta } from "./jar";
import { enqueue } from "./jobs";
import { notifyUpdates, type UpdateReport } from "./notify";
import { serverStatus } from "./pelican";
import { countPlayers } from "./players";
import { planRollout, type Decision } from "./rollout";
import { resolveLatest } from "./sources";
import { errorMessage } from "./util";

export interface UpdateSummary {
  checked: number;
  updated: string[];
  failed: string[];
  /** Neue Version gefunden, aber (noch) nicht überall ausgerollt. */
  available: string[];
}

export interface UpdateOptions {
  /** Nur diese Plugins prüfen. */
  pluginIds?: number[];
  /** Sofort überall ausrollen: ohne Auto-Update, Stufen, Wartungsfenster und trotz früherem Rollback. */
  force?: boolean;
  log?: (message: string) => Promise<void>;
}

const REASONS: Record<Exclude<Decision, "deploy">, string> = {
  stage: "wartet auf den Testserver",
  blocked: "angehalten, der Testserver wurde wegen dieser Version zurückgesetzt",
  window: "wartet auf die erlaubte Uhrzeit",
};

/** Legt den Check als Aufgabe an, ausgeführt wird er vom Worker. */
export async function enqueueUpdateCheck(options: Omit<UpdateOptions, "log"> = {}, title = "Update-Check"): Promise<boolean> {
  const id = await enqueue({
    type: "update-check",
    title,
    payload: { ...options },
    lockKey: "update-check",
    dedupeKey: `update-check:${options.force ? "force" : "auto"}:${options.pluginIds?.join(",") ?? "all"}`,
    timeoutMs: 30 * 60_000,
  });
  return id !== null;
}

interface PendingUpdate {
  plugin: PluginRow;
  version: string;
  jar: JarPackage;
  servers: ServerRow[];
}

/** Gründe, die nur der Server selbst kennt. null bedeutet, dass jetzt ausgerollt werden darf. */
export async function holdBack(server: ServerRow): Promise<string | null> {
  if (await isStartCheckRunning(server.id)) return "Startprüfung läuft noch";
  if (!server.only_empty || !server.auto_restart) return null;
  try {
    if ((await serverStatus(server.pelican_id)).state !== "running") return null;
    const players = await countPlayers(server);
    return players ? `${players} Spieler online` : null;
  } catch (error) {
    return `Spielerzahl nicht abrufbar (${errorMessage(error)})`;
  }
}

/**
 * Prüft Plugins auf neue Releases und rollt sie aus.
 * Pro Server wird gesammelt deployt, damit jeder Server nur einmal neu startet.
 */
export async function runUpdateCheck({ pluginIds, force = false, log = async () => undefined }: UpdateOptions = {}): Promise<UpdateSummary> {
  const [allPlugins, allServers, assignments] = await Promise.all([listPlugins(), listServers(), listAssignments()]);
  const plugins = pluginIds ? allPlugins.filter((plugin) => pluginIds.includes(plugin.id)) : allPlugins;
  const nameOf = (id: number) => allServers.find((server) => server.id === id)?.name ?? `Server ${id}`;

  const pending: PendingUpdate[] = [];
  const summary: UpdateSummary = { checked: plugins.length, updated: [], failed: [], available: [] };
  const report: UpdateReport = { updated: [], failures: [], results: [] };
  const holds = new Map<number, Promise<string | null>>();
  const hold = (server: ServerRow) => {
    if (!holds.has(server.id)) holds.set(server.id, force ? Promise.resolve(null) : holdBack(server));
    return holds.get(server.id)!;
  };

  const fail = async (plugin: PluginRow, error: string) => {
    const name = plugin.name ?? plugin.ref;
    summary.failed.push(name);
    if (plugin.last_error !== error) report.failures.push({ name, error });
    await log(`${name}: ${error}`);
    await markChecked(plugin.id, error);
  };

  for (const plugin of plugins) {
    const label = plugin.name ?? plugin.ref;
    try {
      const release = await resolveLatest(plugin);
      await setLatestRelease(plugin.id, release);

      const own = assignments.filter((entry) => entry.plugin_id === plugin.id);
      const outdated = own.some((entry) => entry.installed_version !== release.version);
      const servers: ServerRow[] = [];
      for (const [serverId, decision] of planRollout(plugin, own, allServers, release.version, { force })) {
        const server = allServers.find((entry) => entry.id === serverId)!;
        const reason = decision === "deploy" ? await hold(server) : REASONS[decision];
        if (reason === null) servers.push(server);
        else await log(`${label} ${release.version} auf ${nameOf(serverId)}: ${reason}`);
      }
      if (servers.length < own.filter((entry) => entry.installed_version !== release.version).length) {
        summary.available.push(label);
      }
      if (!servers.length) {
        if (!outdated) await log(`${label}: ${release.version} ist aktuell`);
        await markChecked(plugin.id, null);
        continue;
      }

      await log(`${label}: lade ${release.version}`);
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
  let canaryReady = false;
  report.results = await Promise.all(
    targets.map(async (server) => {
      const updates = pending.filter((update) => update.servers.includes(server));
      const [result] = await deployToServers(
        [server],
        updates.map((update) => update.jar),
        { restart: Boolean(server.auto_restart), trigger: force ? "manual" : "auto" },
      );
      // Sofort festhalten und nicht erst nach den anderen Servern, denn die Startprüfung läuft schon
      const waiting = new Set((await listStartChecks(server.id)).map((row) => row.plugin_name.toLowerCase()));
      for (const { plugin, version, jar } of updates) {
        const outcome = result.outcomes.find((entry) => entry.plugin === jar.meta.name);
        if (!outcome || outcome.status === "error") continue;
        // Ohne ausstehende Prüfung (lief dort schon oder Prüfung abgeschaltet) gilt die Version als gut
        const verified = !waiting.has(jar.meta.name.toLowerCase());
        await markInstalled(plugin.id, server.id, jar.meta.name, version, verified);
        if (verified && server.canary) canaryReady = true;
      }
      return result;
    }),
  );

  for (const { plugin, version, jar, servers } of pending) {
    const changed: string[] = [];
    const errors: string[] = [];
    for (const server of servers) {
      const outcome = outcomeFor(report.results, server.id, jar.meta.name);
      if (!outcome || outcome.status === "error") {
        errors.push(`${server.name}: ${outcome?.message ?? "kein Ergebnis"}`);
        continue;
      }
      if (outcome.status === "success") changed.push(server.name);
    }

    if (changed.length) {
      summary.updated.push(jar.meta.name);
      report.updated.push({ name: jar.meta.name, from: plugin.current_version, to: version, servers: changed });
      await log(`${jar.meta.name} ${version} verteilt auf ${changed.join(", ")}`);
    }
    if (errors.length) await fail({ ...plugin, name: plugin.name ?? jar.meta.name }, errors.join("; "));
    else await markChecked(plugin.id, null);
  }

  await notifyUpdates(report);
  // Sonst kämen die übrigen Server erst beim nächsten regulären Check dran
  if (canaryReady && !force) {
    await enqueueUpdateCheck({ pluginIds: pending.map((update) => update.plugin.id) }, "Ausrollen nach dem Testserver");
  }
  return summary;
}

function outcomeFor(results: ServerResult[], serverId: number, pluginName: string) {
  return results
    .find((result) => result.serverId === serverId)
    ?.outcomes.find((outcome) => outcome.plugin === pluginName);
}
