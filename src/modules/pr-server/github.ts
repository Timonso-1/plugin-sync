import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import JSZip from "jszip";
import { readPluginMeta } from "../../lib/jar";
import type { JarPackage } from "../../lib/deploy";
import { fetchOk, githubHeaders } from "../../lib/sources";
import { safeJarName } from "../../lib/util";
import type { RepoConfig } from "./config";
import type { PullRequest } from "./policy";

const API = "https://api.github.com/repos";
/** Eigenes Token möglich, weil dieses Modul zusätzlich Kommentare schreiben darf. */
const headers = () => githubHeaders(undefined, process.env.GITHUB_PR_TOKEN || process.env.GITHUB_TOKEN);

const get = async <T>(path: string) => (await (await fetchOk(`${API}/${path}`, { headers: headers() })).json()) as T;

interface ApiPull {
  number: number;
  title: string;
  state: "open" | "closed";
  user: { login: string } | null;
  head: { sha: string; repo: { id: number } | null };
  base: { repo: { id: number } };
}

const toPull = (pull: ApiPull): PullRequest => ({
  number: pull.number,
  title: pull.title,
  state: pull.state,
  author: pull.user?.login ?? "",
  headSha: pull.head.sha,
  headRepoId: pull.head.repo?.id ?? null,
  baseRepoId: pull.base.repo.id,
});

export async function getPull(repo: string, number: number): Promise<PullRequest> {
  return toPull(await get<ApiPull>(`${repo}/pulls/${number}`));
}

/** Offene PRs eines Branches im selben Repo. */
export async function findPullNumbers(repo: string, branch: string): Promise<number[]> {
  const owner = repo.split("/")[0];
  const pulls = await get<ApiPull[]>(`${repo}/pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}`);
  return pulls.map((pull) => pull.number);
}

export async function successfulRuns(repo: string, sha: string): Promise<number[]> {
  const { workflow_runs } = await get<{ workflow_runs: { id: number; head_sha: string }[] }>(
    `${repo}/actions/runs?event=pull_request&status=success&head_sha=${sha}&per_page=20`,
  );
  return workflow_runs.filter((run) => run.head_sha === sha).map((run) => run.id);
}

interface Artifact {
  id: number;
  name: string;
  size_in_bytes: number;
  expired: boolean;
  digest?: string | null;
  workflow_run?: { head_sha: string } | null;
}

const MAX_ARTIFACT_BYTES = 200 * 1024 * 1024;
const MAX_JAR_BYTES = 200 * 1024 * 1024;

/** Sucht in den Läufen das erste passende Artefakt zu genau diesem Commit. */
export async function findArtifact(repo: string, runs: number[], sha: string, config: RepoConfig): Promise<Artifact | null> {
  const pattern = new RegExp(config.artifact || ".", "i");
  for (const run of runs) {
    const { artifacts } = await get<{ artifacts: Artifact[] }>(`${repo}/actions/runs/${run}/artifacts?per_page=100`);
    const match = artifacts.find(
      (artifact) => !artifact.expired && pattern.test(artifact.name) && (artifact.workflow_run?.head_sha ?? sha) === sha,
    );
    if (match) return match;
  }
  return null;
}

export async function downloadArtifactJar(repo: string, artifact: Artifact, config: RepoConfig): Promise<JarPackage> {
  if (artifact.size_in_bytes > MAX_ARTIFACT_BYTES) throw new Error(`Artefakt ${artifact.name} ist größer als 200 MB`);
  const response = await fetchOk(`${API}/${repo}/actions/artifacts/${artifact.id}/zip`, { headers: headers() });
  const data = Buffer.from(await response.arrayBuffer());
  const digest = artifact.digest?.match(/^sha256:([0-9a-f]{64})$/i)?.[1];
  if (digest && createHash("sha256").update(data).digest("hex") !== digest.toLowerCase()) {
    throw new Error("Prüfsumme des Artefakts stimmt nicht");
  }
  return pickJar(data, config);
}

/** Holt die Plugin-JAR aus dem ZIP des Artefakts. */
export async function pickJar(zipData: Buffer, config: Pick<RepoConfig, "jar">): Promise<JarPackage> {
  const zip = await JSZip.loadAsync(zipData);
  const pattern = new RegExp(config.jar || "\\.jar$", "i");
  const entries = Object.values(zip.files).filter((entry) => {
    const name = entry.name.split("/").pop()!;
    return !entry.dir && /\.jar$/i.test(name) && pattern.test(name) && !/-(sources|javadoc)\.jar$/i.test(name);
  });

  const jars: JarPackage[] = [];
  for (const entry of entries) {
    const chunks: Buffer[] = [];
    let size = 0;
    // JSZip liefert einen alten Stream ohne async-Iterator, daher wrap(). Größe beim Entpacken zählen, die Angabe im ZIP kann falsch sein
    for await (const chunk of new Readable().wrap(entry.nodeStream()) as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > MAX_JAR_BYTES) throw new Error(`${entry.name} ist entpackt größer als 200 MB`);
      chunks.push(chunk);
    }
    const data = Buffer.concat(chunks);
    const meta = await readPluginMeta(data);
    const fileName = safeJarName(entry.name);
    if (meta && fileName) jars.push({ meta, fileName, data });
  }
  if (!jars.length) throw new Error("Im Artefakt ist keine passende Plugin-JAR");
  if (jars.length > 1) {
    throw new Error(`Mehrere Plugin-JARs im Artefakt (${jars.map((jar) => jar.fileName).join(", ")}), bitte JAR-Filter eintragen`);
  }
  return jars[0];
}

const MARKER = "<!-- plugin-sync:pr-server -->";

/** Ein einziger Kommentar pro PR, der aktualisiert wird. Gibt seine ID zurück. */
export async function saveComment(repo: string, number: number, commentId: number | null, text: string): Promise<number> {
  const send = (path: string, method: string) =>
    fetch(`${API}/${repo}/${path}`, {
      method,
      headers: { ...headers(), "Content-Type": "application/json" },
      body: JSON.stringify({ body: `${MARKER}\n${text}` }),
      signal: AbortSignal.timeout(30_000),
    });
  let response = commentId ? await send(`issues/comments/${commentId}`, "PATCH") : null;
  // Von Hand gelöscht: neu anlegen
  if (!response || response.status === 404) response = await send(`issues/${number}/comments`, "POST");
  if (!response.ok) throw new Error(`Kommentar am PR nicht möglich (${response.status}). Braucht das Token Schreibrechte?`);
  return ((await response.json()) as { id: number }).id;
}
