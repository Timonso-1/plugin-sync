import { createHash } from "node:crypto";
import type { PluginRow } from "./db";
import { safeJarName, splitList } from "./util";

const USER_AGENT = "Timonso-1/plugin-sync";
const TIMEOUT_MS = 2 * 60_000;

export interface ResolvedRelease {
  version: string;
  fileName: string;
  download(): Promise<Buffer>;
}

export function resolveLatest(plugin: PluginRow): Promise<ResolvedRelease> {
  return plugin.source === "github" ? latestGithub(plugin) : latestModrinth(plugin);
}

async function fetchOk(url: string, init?: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    const reason = error instanceof Error && error.name === "TimeoutError" ? "Zeitüberschreitung" : "nicht erreichbar";
    throw new Error(`${new URL(url).host}: ${reason}`);
  }
  if ((response.status === 403 || response.status === 429) && response.headers.get("x-ratelimit-remaining") === "0") {
    throw new Error(`${new URL(url).host}: Anfragelimit erreicht, nächster Versuch beim nächsten Check`);
  }
  if (!response.ok) throw new Error(`${response.status} ${response.statusText} bei ${url}`);
  return response;
}

/** Lädt die Datei und vergleicht sie mit der Prüfsumme der Quelle, falls es eine gibt. */
async function download(response: Response, algorithm: "sha256" | "sha512", expected?: string | null): Promise<Buffer> {
  const data = Buffer.from(await response.arrayBuffer());
  if (expected && createHash(algorithm).update(data).digest("hex") !== expected.toLowerCase()) {
    throw new Error("Prüfsumme der heruntergeladenen Datei stimmt nicht");
  }
  return data;
}

function jarName(value: string): string {
  const name = safeJarName(value);
  if (!name) throw new Error(`Ungültiger Dateiname in der Quelle: ${value.slice(0, 100)}`);
  return name;
}

// --- GitHub Releases ---

interface GithubAsset {
  id: number;
  name: string;
  /** Format "sha256:...", fehlt bei älteren Assets. */
  digest?: string | null;
}

interface GithubRelease {
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
  assets: GithubAsset[];
}

function githubHeaders(accept = "application/vnd.github+json"): HeadersInit {
  const token = process.env.GITHUB_TOKEN;
  return {
    Accept: accept,
    "User-Agent": USER_AGENT,
    "X-GitHub-Api-Version": "2022-11-28",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function latestGithub(plugin: PluginRow): Promise<ResolvedRelease> {
  let release: GithubRelease | undefined;
  if (plugin.stable_only) {
    // /releases/latest ignoriert Drafts und Pre-Releases
    release = (await (
      await fetchOk(`https://api.github.com/repos/${plugin.ref}/releases/latest`, { headers: githubHeaders() })
    ).json()) as GithubRelease;
  } else {
    const releases = (await (
      await fetchOk(`https://api.github.com/repos/${plugin.ref}/releases?per_page=10`, { headers: githubHeaders() })
    ).json()) as GithubRelease[];
    release = releases.find((candidate) => !candidate.draft);
  }
  if (!release) throw new Error("Keine Releases gefunden");

  const pattern = new RegExp(plugin.asset_pattern || "\\.jar$", "i");
  const asset = release.assets.find(
    (candidate) => pattern.test(candidate.name) && !/-(sources|javadoc)\.jar$/i.test(candidate.name),
  );
  if (!asset) throw new Error(`Release ${release.tag_name} hat kein Asset passend zu /${pattern.source}/`);

  return {
    version: release.tag_name,
    fileName: jarName(asset.name),
    // Asset-Endpunkt statt browser_download_url, damit private Repos mit Token funktionieren
    download: async () =>
      download(
        await fetchOk(`https://api.github.com/repos/${plugin.ref}/releases/assets/${asset.id}`, {
          headers: githubHeaders("application/octet-stream"),
        }),
        "sha256",
        asset.digest?.startsWith("sha256:") ? asset.digest.slice(7) : null,
      ),
  };
}

// --- Modrinth ---

interface ModrinthFile {
  url: string;
  filename: string;
  primary: boolean;
  hashes?: { sha512?: string };
}

interface ModrinthVersion {
  version_number: string;
  version_type: "release" | "beta" | "alpha";
  date_published: string;
  files: ModrinthFile[];
}

async function latestModrinth(plugin: PluginRow): Promise<ResolvedRelease> {
  const params = new URLSearchParams();
  const loaders = splitList(plugin.loaders);
  const gameVersions = splitList(plugin.game_version);
  if (loaders.length) params.set("loaders", JSON.stringify(loaders));
  if (gameVersions.length) params.set("game_versions", JSON.stringify(gameVersions));

  const versions = (await (
    await fetchOk(`https://api.modrinth.com/v2/project/${encodeURIComponent(plugin.ref)}/version?${params}`, {
      headers: { "User-Agent": USER_AGENT },
    })
  ).json()) as ModrinthVersion[];

  const latest = versions
    .filter((version) => !plugin.stable_only || version.version_type === "release")
    .sort((a, b) => b.date_published.localeCompare(a.date_published))[0];
  if (!latest) {
    throw new Error(
      `Keine passende ${plugin.stable_only ? "stabile " : ""}Version auf Modrinth gefunden (Loader/Spielversion prüfen)`,
    );
  }

  const file = latest.files.find((candidate) => candidate.primary) ?? latest.files[0];
  if (!file) throw new Error(`Version ${latest.version_number} hat keine Datei`);

  return {
    version: latest.version_number,
    fileName: jarName(file.filename),
    download: async () =>
      download(await fetchOk(file.url, { headers: { "User-Agent": USER_AGENT } }), "sha512", file.hashes?.sha512),
  };
}
