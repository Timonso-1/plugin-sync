import { getServer, type PluginRow, type ServerRow } from "../../lib/db";
import { deployToServers, type JarPackage } from "../../lib/deploy";
import { readPluginMeta } from "../../lib/jar";
import { enqueue } from "../../lib/jobs";
import { withLock } from "../../lib/lock";
import { notifyProblem } from "../../lib/notify";
import { createFolder, listFiles, PelicanError, power, serverDetails, serverStatus, writeFile } from "../../lib/pelican";
import { concerns, findLoadErrors, readLatestLog } from "../../lib/server-log";
import { resolveLatest } from "../../lib/sources";
import { waitForStart } from "../../lib/start";
import { sleep, startTimeoutMs, timing } from "../../lib/timing";
import { errorMessage, PermanentError } from "../../lib/util";
import type { JobContext } from "../../worker/handlers";
import { getModuleConfig } from "../config";
import { missingSettings, type PrServerConfig, type RepoConfig } from "./config";
import { buildFiles } from "./files";
import { downloadArtifactJar, findArtifact, getPull, saveComment, successfulRuns } from "./github";
import { createPanelServer, deletePanelServer, ensureDatabase, findPanelServer, getPanelServer } from "./panel";
import { findRepo, refuseDelete, rejectPull, type PanelServerIdentity } from "./policy";
import {
  countOccupied,
  findPrServer,
  getPrServer,
  listActive,
  managedIdentifiers,
  openPrServer,
  registerServer,
  setExpiry,
  unregisterServer,
  updatePrServer,
  type PrServerRow,
} from "./store";

const INSTALL_TIMEOUT_MS = 10 * 60_000;
const lockKey = (repo: string, number: number) => `pr:${repo.toLowerCase()}#${number}`;

export const enqueuePrDeploy = (repo: string, number: number) =>
  enqueue({
    type: "pr-deploy",
    title: `Testserver für ${repo}#${number}`,
    payload: { repo, number },
    lockKey: lockKey(repo, number),
    dedupeKey: `pr-deploy:${repo.toLowerCase()}#${number}`,
    maxAttempts: 3,
    timeoutMs: INSTALL_TIMEOUT_MS + startTimeoutMs() + 10 * 60_000,
  });

export const enqueuePrDelete = (row: Pick<PrServerRow, "id" | "repo" | "pr_number">, reason: DeleteReason) =>
  enqueue({
    type: "pr-delete",
    title: `Testserver von ${row.repo}#${row.pr_number} löschen`,
    payload: { id: row.id, reason },
    lockKey: lockKey(row.repo, row.pr_number),
    dedupeKey: `pr-delete:${row.id}`,
    maxAttempts: 5,
    timeoutMs: 5 * 60_000,
  });

export type DeleteReason = "closed" | "expired" | "manual";

// --- Kommentar am PR, auf Englisch wie die PRs selbst ---

const code = (text: string) => `\`${text.replace(/[`\r\n]/g, " ").slice(0, 300)}\``;

async function comment(row: PrServerRow, lines: string[], log: JobContext["log"]): Promise<void> {
  const text = ["**Test server**", "", ...lines, "", `Commit ${row.head_sha.slice(0, 7)}`].join("\n");
  try {
    const id = await saveComment(row.repo, row.pr_number, row.comment_id, text);
    row.comment_id = id;
    await updatePrServer(row.id, { comment_id: id });
  } catch (error) {
    // Ein fehlender Kommentar soll weder Server noch Löschen aufhalten
    await log(errorMessage(error));
  }
}

// --- Anlegen und aktualisieren ---

export async function deployPr({ repo, number }: { repo: string; number: number }, context: JobContext): Promise<void> {
  const { log } = context;
  const config = await getModuleConfig("pr-server");
  // Der Webhook ist nur der Anstoß. Was gilt, sagt die GitHub-API.
  const pull = await getPull(repo, number);
  const existing = await findPrServer(repo, number);
  const rejection = rejectPull(pull, repo, config);
  if (rejection) {
    await log(`Kein Testserver: ${rejection}`);
    if (existing && existing.status !== "deleted" && pull.state === "closed") await enqueuePrDelete(existing, "closed");
    return;
  }
  const missing = missingSettings(config);
  if (missing.length) throw new PermanentError(`Einstellungen unvollständig: ${missing.join(", ")}`);

  const repoConfig = findRepo(config, repo)!;
  const artifact = await findArtifact(repo, await successfulRuns(repo, pull.headSha), pull.headSha, repoConfig);
  if (!artifact) {
    await log(`Noch kein passendes Artefakt für ${pull.headSha.slice(0, 7)}`);
    return;
  }

  let row = await openPrServer(repo, pull);
  // Platz prüfen und belegen in einem Schritt, sonst könnten zwei PRs gleichzeitig den letzten nehmen
  const hasSlot = await withLock("pr-capacity", async () => {
    if (row.status !== "waiting") return true;
    if ((await countOccupied(row.id)) >= config.maxServers) return false;
    await updatePrServer(row.id, { status: "creating", error: null });
    return true;
  });
  if (!hasSlot) {
    await log(`Alle ${config.maxServers} Plätze sind belegt, ${repo}#${number} wartet`);
    await comment(row, [`Waiting for a free slot (${config.maxServers} of ${config.maxServers} in use).`], log);
    return;
  }
  row = (await getPrServer(row.id))!;

  try {
    await log(`Lade Artefakt ${artifact.name}`);
    const jar = await downloadArtifactJar(repo, artifact, repoConfig);
    const server = await ensureServer(row, config, repoConfig, context);
    await installAndStart(row, server, jar, config, context);
  } catch (error) {
    const message = errorMessage(error);
    await updatePrServer(row.id, { status: "failed", error: message });
    await setExpiry(row.id, config.expiryHours);
    // Details können Interna des Panels enthalten und stehen deshalb nur im Aufgaben-Log
    await comment(row, ["Setup failed. See the PluginSync job log for details."], log);
    throw error;
  }
}

async function ensureServer(
  row: PrServerRow,
  config: PrServerConfig,
  repoConfig: RepoConfig,
  { log, checkpoint }: JobContext,
): Promise<ServerRow> {
  if (row.server_id !== null) {
    const known = await getServer(row.server_id);
    if (known && (await getPanelServer(row.panel_id!))) return known;
    await log("Der bisherige Testserver existiert nicht mehr, lege einen neuen an");
  }

  // Nach einem Abbruch kann der Server schon existieren, obwohl seine ID nie gespeichert wurde
  let panelServer = await findPanelServer(row.external_id);
  if (!panelServer) {
    await log("Lege den Server in Pelican an");
    panelServer = await createPanelServer(config, `PR ${row.repo}#${row.pr_number}`, row.external_id);
  }
  await updatePrServer(row.id, { panel_id: panelServer.id });
  row.panel_id = panelServer.id;

  await waitForInstall(panelServer, log, checkpoint);
  const database = config.databaseHostId
    ? await ensureDatabase(panelServer.id, panelServer.identifier, config.databaseHostId)
    : null;
  for (const file of buildFiles(config, `${row.repo}#${row.pr_number}`, database)) {
    await writeFile(panelServer.identifier, file.path, file.content);
  }
  const root = await listFiles(panelServer.identifier, "/");
  if (!root.some((file) => !file.is_file && file.name === "plugins")) {
    await createFolder(panelServer.identifier, "/", "plugins");
  }

  const server = await registerServer(row, panelServer.identifier);
  if (repoConfig.dependencies.length) await installDependencies(server, repoConfig.dependencies, log);
  // Erst jetzt gilt die Einrichtung als fertig. Ein neuer Versuch nach einem Fehler beginnt sonst zu spät.
  await updatePrServer(row.id, { server_id: server.id });
  row.server_id = server.id;
  return server;
}

async function waitForInstall(server: PanelServerIdentity, log: JobContext["log"], checkpoint: () => void): Promise<void> {
  await log("Warte auf die Installation");
  const deadline = Date.now() + INSTALL_TIMEOUT_MS;
  while (Date.now() < deadline) {
    checkpoint();
    const details = await serverDetails(server.identifier).catch((error) => {
      // Während der Installation antwortet das Panel teils mit 409
      if (error instanceof PelicanError && error.status !== 409 && error.status < 500) throw error;
      return null;
    });
    if (details?.status?.endsWith("_failed")) throw new Error("Die Installation des Servers ist fehlgeschlagen");
    if (details && !details.installing && details.status === null) return;
    await sleep(timing.pollMs);
  }
  throw new Error("Die Installation des Servers wurde nicht rechtzeitig fertig");
}

async function installDependencies(server: ServerRow, slugs: string[], log: JobContext["log"]): Promise<void> {
  const jars: JarPackage[] = [];
  for (const slug of slugs) {
    const plugin = {
      source: "modrinth",
      ref: slug,
      loaders: "paper",
      game_version: null,
      asset_pattern: null,
      stable_only: 1,
    } as PluginRow;
    const release = await resolveLatest(plugin);
    const data = await release.download();
    const meta = await readPluginMeta(data);
    if (!meta) throw new Error(`Abhängigkeit ${slug} ist kein Plugin`);
    jars.push({ meta, fileName: release.fileName, data });
    await log(`Abhängigkeit ${meta.name} ${release.version}`);
  }
  await deploy(server, jars);
}

/** Derselbe Weg wie bei jedem anderen Deploy, nur ohne automatischen Rollback: Fehler sollen hier sichtbar bleiben. */
async function deploy(server: ServerRow, jars: JarPackage[]): Promise<void> {
  const [result] = await deployToServers([server], jars, { restart: false, trigger: "auto", startCheck: false });
  const failed = result.outcomes.find((outcome) => outcome.status === "error");
  if (failed) throw new Error(`${failed.plugin}: ${failed.message}`);
}

async function installAndStart(
  row: PrServerRow,
  server: ServerRow,
  jar: JarPackage,
  config: PrServerConfig,
  { log, checkpoint }: JobContext,
): Promise<void> {
  await log(`Installiere ${jar.meta.name} ${jar.meta.version ?? ""}`);
  await deploy(server, [jar]);

  const since = Date.now();
  const { state } = await serverStatus(server.pelican_id);
  await power(server.pelican_id, state === "offline" || state === "stopped" ? "start" : "restart");
  await log("Warte auf den Start");
  const outcome = await waitForStart(server.pelican_id, since, checkpoint);

  await sleep(timing.settleMs);
  const content = await readLatestLog(server.pelican_id);
  const target = { plugin_name: jar.meta.name, file_name: jar.fileName };
  const loadError = findLoadErrors(content ?? "").find((error) => concerns(error, target));

  const details = await serverDetails(server.pelican_id);
  const host = config.host || details.address?.host;
  const address = host && details.address ? `${host}:${details.address.port}` : null;
  const problem =
    outcome === "crashed"
      ? "Server crashed on startup"
      : outcome === "timeout"
        ? "Server did not start in time"
        : loadError
          ? "Plugin failed to load"
          : null;

  await updatePrServer(row.id, {
    status: problem ? "failed" : "running",
    address,
    error: problem ? [problem, loadError?.line].filter(Boolean).join(": ") : null,
  });
  await setExpiry(row.id, config.expiryHours);
  await log(problem ? `${problem}${loadError ? `: ${loadError.line}` : ""}` : `Läuft unter ${address}`);
  await comment(
    row,
    [
      problem ? `Status: **${problem}**` : "Status: **running**",
      ...(loadError ? ["", code(loadError.line)] : []),
      ...(address && outcome === "ok" ? ["", `Address: ${code(address)}`] : []),
      "",
      `Plugin: ${code(`${jar.meta.name} ${jar.meta.version ?? ""}`.trim())}`,
      `Whitelist is on. The server is deleted when the PR is closed or after ${config.expiryHours} hours without a new commit.`,
    ],
    log,
  );
}

// --- Löschen ---

export async function deletePr({ id, reason }: { id: number; reason: DeleteReason }, { log }: JobContext): Promise<void> {
  const row = await getPrServer(id);
  if (!row || row.status === "deleted") return;
  if (reason === "expired" && !(await listActive()).some((entry) => entry.id === id && entry.expired)) {
    await log("Seitdem gab es einen neuen Commit, der Server bleibt");
    return;
  }

  const server = row.panel_id === null ? await findPanelServer(row.external_id) : await getPanelServer(row.panel_id);
  if (server) {
    const refusal = refuseDelete(row, server, await managedIdentifiers());
    if (refusal) {
      const message = `Server ${server.identifier} wird nicht gelöscht: ${refusal}`;
      await updatePrServer(id, { status: "failed", error: message });
      await notifyProblem(`Testserver von ${row.repo}#${row.pr_number} nicht gelöscht`, message);
      throw new PermanentError(message);
    }
    await deletePanelServer(server.id);
    await log(`Server ${server.identifier} gelöscht`);
  } else await log("In Pelican gibt es den Server nicht mehr");

  if (server) await unregisterServer(server.identifier);
  else if (row.server_id !== null) {
    const known = await getServer(row.server_id);
    if (known) await unregisterServer(known.pelican_id);
  }
  await updatePrServer(id, { status: "deleted", panel_id: null, server_id: null, address: null, error: null });
  const why = { closed: "the PR was closed", expired: "it expired. Push a new commit to get a new one", manual: "it was removed by hand" };
  await comment(row, [`Deleted because ${why[reason]}.`], log);

  const next = (await listActive()).find((entry) => entry.status === "waiting");
  if (next) await enqueuePrDeploy(next.repo, next.pr_number);
}

/**
 * Räumt ab, was abgelaufen ist oder dessen PR geschlossen wurde, während der Webhook ausfiel.
 * Läuft auch bei abgeschaltetem Modul, damit keine Server liegen bleiben.
 */
export async function cleanupPrServers({ log }: Pick<JobContext, "log">): Promise<void> {
  for (const row of await listActive()) {
    if (row.expired) {
      await log(`${row.repo}#${row.pr_number} ist abgelaufen`);
      await enqueuePrDelete(row, "expired");
      continue;
    }
    try {
      if ((await getPull(row.repo, row.pr_number)).state === "closed") {
        await log(`${row.repo}#${row.pr_number} ist geschlossen`);
        await enqueuePrDelete(row, "closed");
      }
    } catch (error) {
      await log(`${row.repo}#${row.pr_number}: ${errorMessage(error)}`);
    }
  }
}
