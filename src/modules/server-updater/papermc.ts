import { download, fetchOk, USER_AGENT } from "../../lib/sources";

/** Downloads-Service v3 von PaperMC, https://docs.papermc.io/misc/downloads-service/ */
const BASE = "https://fill.papermc.io/v3/projects";

export const PROJECTS = ["paper", "velocity"] as const;
export type Project = (typeof PROJECTS)[number];
export const isProject = (value: string): value is Project => (PROJECTS as readonly string[]).includes(value);

type Channel = "ALPHA" | "BETA" | "STABLE" | "RECOMMENDED";

export interface Build {
  id: number;
  channel: Channel;
  sha256: string;
  size: number;
  url: string;
}

const get = async (path: string) => (await fetchOk(`${BASE}/${path}`, { headers: { "User-Agent": USER_AGENT } })).json();

/** Alle Versionen, neueste zuerst. */
export async function listVersions(project: Project): Promise<string[]> {
  const { versions } = (await get(project)) as { versions: Record<string, string[]> };
  return Object.values(versions).flat();
}

export async function listBuilds(project: Project, version: string): Promise<Build[]> {
  const builds = (await get(`${project}/versions/${encodeURIComponent(version)}/builds`)) as {
    id: number;
    channel: Channel;
    downloads: Record<string, { checksums: { sha256: string }; size: number; url: string }>;
  }[];
  return builds
    .flatMap(({ id, channel, downloads }) => {
      const file = downloads["server:default"];
      return file ? [{ id, channel, sha256: file.checksums.sha256, size: file.size, url: file.url }] : [];
    })
    .sort((a, b) => b.id - a.id);
}

export function latestBuild(builds: Build[], allowUnstable: boolean): Build | null {
  return builds.find((build) => allowUnstable || build.channel === "STABLE" || build.channel === "RECOMMENDED") ?? null;
}

export async function downloadBuild(build: Build): Promise<Buffer> {
  return download(await fetchOk(build.url, { headers: { "User-Agent": USER_AGENT } }), "sha256", build.sha256);
}

/** Findet Version und Build einer JAR über ihre Prüfsumme. */
export async function identify(
  project: Project,
  sha256: string,
  preferred: string | null,
  checkpoint: () => void = () => undefined,
): Promise<{ version: string; build: number } | null> {
  const versions = await listVersions(project);
  const ordered = [...new Set([...(preferred ? [preferred] : []), ...versions])];
  for (const version of ordered) {
    checkpoint();
    const match = (await listBuilds(project, version)).find((build) => build.sha256 === sha256);
    if (match) return { version, build: match.id };
  }
  return null;
}

const versionCache = new Map<Project, { versions: string[]; expires: number }>();

/** Für die Oberfläche: eine Stunde zwischengespeichert, und eine langsame Antwort hält die Seite nicht auf. */
export async function versionsForDisplay(project: Project): Promise<string[]> {
  const cached = versionCache.get(project);
  if (cached && cached.expires > Date.now()) return cached.versions;
  const loading = listVersions(project).then((versions) => {
    versionCache.set(project, { versions, expires: Date.now() + 3_600_000 });
    return versions;
  });
  const fallback = cached?.versions ?? [];
  return Promise.race([
    loading.catch(() => fallback),
    new Promise<string[]>((resolve) => setTimeout(() => resolve(fallback), 3_000)),
  ]);
}
