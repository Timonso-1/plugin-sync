import { addPlugin, listServers, markInstalled, type PluginRow, type ServerRow } from "./db";
import type { InstalledJar } from "./inventory";
import { modrinthByHash, modrinthProjects } from "./sources";

export interface Suggestion {
  projectId: string;
  slug: string;
  title: string;
  loader: string;
  /** Plugin-Name aus der JAR. */
  pluginName: string;
  installed: { serverId: number; version: string }[];
}

type Installed = { server: Pick<ServerRow, "id">; jars: InstalledJar[] };

function loaderFor(kind: string, loaders: string[]): string {
  if (kind === "velocity") return "velocity";
  return ["paper", "purpur", "folia", "spigot", "bukkit"].find((loader) => loaders.includes(loader)) ?? loaders[0] ?? "paper";
}

/** Findet installierte Plugins, die auf Modrinth liegen und noch nicht überwacht werden. */
export async function findSuggestions(installed: Installed[], plugins: PluginRow[]): Promise<Suggestion[]> {
  const known = new Set(plugins.flatMap((plugin) => [plugin.name, plugin.ref]).map((name) => name?.toLowerCase()));
  const candidates = installed.flatMap(({ server, jars }) =>
    jars.flatMap((jar) =>
      jar.meta && !known.has(jar.meta.name.toLowerCase()) ? [{ serverId: server.id, meta: jar.meta, sha512: jar.sha512 }] : [],
    ),
  );
  const matches = await modrinthByHash([...new Set(candidates.map((entry) => entry.sha512))]);
  const projects = new Map(
    (await modrinthProjects([...new Set(Object.values(matches).map((match) => match.project_id))])).map((project) => [
      project.id,
      project,
    ]),
  );

  const suggestions = new Map<string, Suggestion>();
  for (const { serverId, meta, sha512 } of candidates) {
    const match = matches[sha512];
    const project = match && projects.get(match.project_id);
    if (!match || !project || known.has(project.slug.toLowerCase())) continue;
    // Velocity- und Paper-Fassung desselben Projekts sind getrennte Einträge
    const loader = loaderFor(meta.kind, match.loaders);
    const key = `${project.id}:${loader}`;
    const suggestion = suggestions.get(key) ?? {
      projectId: project.id,
      slug: project.slug,
      title: project.title,
      loader,
      pluginName: meta.name,
      installed: [],
    };
    if (!suggestion.installed.some((entry) => entry.serverId === serverId)) {
      suggestion.installed.push({ serverId, version: match.version_number });
    }
    suggestions.set(key, suggestion);
  }
  return [...suggestions.values()].sort((a, b) => a.title.localeCompare(b.title, "de"));
}

/** Übernimmt Vorschläge ohne Auto-Update. So ändert sich auf den Servern erst etwas, wenn man es einschaltet. */
export async function adopt(suggestions: Suggestion[]): Promise<void> {
  const valid = new Set((await listServers()).map((server) => server.id));
  for (const suggestion of suggestions) {
    const installed = suggestion.installed.filter((entry) => valid.has(entry.serverId));
    const id = await addPlugin(
      {
        source: "modrinth",
        ref: suggestion.slug,
        asset_pattern: null,
        loaders: suggestion.loader,
        game_version: null,
        auto_update: false,
        stable_only: true,
      },
      installed.map((entry) => entry.serverId),
    );
    for (const { serverId, version } of installed) await markInstalled(id, serverId, suggestion.pluginName, version, true);
  }
}
