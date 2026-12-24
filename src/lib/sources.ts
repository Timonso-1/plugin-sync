import { createHash } from "node:crypto";
import type { PluginRow } from "./db";
import { safeJarName, splitList } from "./util";

/** PaperMC verlangt eine Kontaktmöglichkeit, Modrinth empfiehlt sie. */
export const USER_AGENT = "Timonso-1/plugin-sync (https://github.com/Timonso-1/plugin-sync)";
const TIMEOUT_MS = 2 * 60_000;

export interface ResolvedRelease {
  version: string;
  fileName: string;
  changelog: string | null;
  url: string | null;
  download(): Promise<Buffer>;
}

export function resolveLatest(plugin: PluginRow): Promise<ResolvedRelease> {
  switch (plugin.source) {
    case "github":
      return latestGithub(plugin);
    case "modrinth":
      return latestModrinth(plugin);
    case "hangar":
      return latestHangar(plugin);
  }
}

export async function fetchOk(url: string, init?: RequestInit): Promise<Response> {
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
export async function download(response: Response, algorithm: "sha256" | "sha512", expected?: string | null): Promise<Buffer> {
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
  body?: string | null;
  html_url?: string;
  assets: GithubAsset[];
}

export function githubHeaders(accept = "application/vnd.github+json", token = process.env.GITHUB_TOKEN): HeadersInit {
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
    changelog: release.body?.trim() || null,
    url: release.html_url ?? null,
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
  changelog?: string | null;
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
    changelog: latest.changelog?.trim() || null,
    url: `https://modrinth.com/project/${encodeURIComponent(plugin.ref)}/version/${encodeURIComponent(latest.version_number)}`,
    download: async () =>
      download(await fetchOk(file.url, { headers: { "User-Agent": USER_AGENT } }), "sha512", file.hashes?.sha512),
  };
}

// --- Hangar ---

interface HangarVersion {
  name: string;
  createdAt: string;
  description?: string | null;
  visibility: string;
  channel: { name: string; flags: string[] };
  downloads: Partial<
    Record<
      string,
      { fileInfo: { name: string; sha256Hash: string } | null; externalUrl: string | null; downloadUrl: string | null }
    >
  >;
}

async function latestHangar(plugin: PluginRow): Promise<ResolvedRelease> {
  const platform = (splitList(plugin.loaders)[0] ?? "paper").toUpperCase();
  // Mehr als 25 Einträge pro Seite erlaubt Hangar nicht
  const params = new URLSearchParams({ limit: "25", offset: "0", platform });
  for (const version of splitList(plugin.game_version)) params.append("platformVersion", version);

  const { result } = (await (
    await fetchOk(`https://hangar.papermc.io/api/v1/projects/${encodeURIComponent(plugin.ref)}/versions?${params}`, {
      headers: { "User-Agent": USER_AGENT },
    })
  ).json()) as { result: HangarVersion[] };

  const latest = result
    .filter((version) => version.visibility === "public" && version.downloads[platform])
    .filter((version) => !plugin.stable_only || !version.channel.flags.includes("UNSTABLE"))
    .filter((version) => !plugin.stable_only || !/alpha|beta|snapshot/i.test(version.channel.name))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  if (!latest) {
    throw new Error(
      `Keine passende ${plugin.stable_only ? "stabile " : ""}Version auf Hangar gefunden (Plattform/Spielversion prüfen)`,
    );
  }

  const { fileInfo, downloadUrl } = latest.downloads[platform]!;
  if (!fileInfo || !downloadUrl) {
    throw new Error(`Version ${latest.name} liegt nicht auf Hangar, sondern auf einer externen Seite`);
  }
  return {
    version: latest.name,
    fileName: jarName(fileInfo.name),
    changelog: latest.description?.trim() || null,
    // Die Projektseite braucht den Autor im Pfad, den diese Antwort nicht enthält
    url: null,
    download: async () =>
      download(await fetchOk(downloadUrl, { headers: { "User-Agent": USER_AGENT } }), "sha256", fileInfo.sha256Hash),
  };
}

// --- Modrinth-Abgleich über Prüfsummen ---

export interface ModrinthMatch {
  project_id: string;
  version_number: string;
  loaders: string[];
}

export async function modrinthByHash(hashes: string[]): Promise<Record<string, ModrinthMatch>> {
  if (!hashes.length) return {};
  const response = await fetchOk("https://api.modrinth.com/v2/version_files", {
    method: "POST",
    headers: { "User-Agent": USER_AGENT, "Content-Type": "application/json" },
    body: JSON.stringify({ hashes, algorithm: "sha512" }),
  });
  return (await response.json()) as Record<string, ModrinthMatch>;
}

export async function modrinthProjects(ids: string[]): Promise<{ id: string; slug: string; title: string }[]> {
  if (!ids.length) return [];
  const response = await fetchOk(`https://api.modrinth.com/v2/projects?ids=${encodeURIComponent(JSON.stringify(ids))}`, {
    headers: { "User-Agent": USER_AGENT },
  });
  return (await response.json()) as { id: string; slug: string; title: string }[];
}
