import type { PrServerConfig, RepoConfig } from "./config";

export interface PullRequest {
  number: number;
  title: string;
  state: "open" | "closed";
  author: string;
  headSha: string;
  /** null, wenn das Quell-Repo gelöscht wurde. */
  headRepoId: number | null;
  baseRepoId: number;
}

export const findRepo = (config: PrServerConfig, repo: string): RepoConfig | undefined =>
  config.repos.find((entry) => entry.repo.toLowerCase() === repo.toLowerCase());

/** Gibt den Grund zurück, warum dieser PR keinen Server bekommt. */
export function rejectPull(pull: PullRequest, repo: string, config: PrServerConfig): string | null {
  if (!config.enabled) return "Modul ist abgeschaltet";
  if (!findRepo(config, repo)) return "Repository ist nicht eingetragen";
  if (pull.state !== "open") return "PR ist geschlossen";
  if (pull.headRepoId === null || pull.headRepoId !== pull.baseRepoId) return "PR kommt aus einem Fork";
  if (!config.allowedAuthors.some((login) => login.toLowerCase() === pull.author.toLowerCase())) {
    return `${pull.author} ist nicht freigegeben`;
  }
  return null;
}

export const EXTERNAL_PREFIX = "pluginsync-pr:";

export interface PanelServerIdentity {
  id: number;
  identifier: string;
  external_id: string | null;
}

/**
 * Gelöscht wird nur, was dieses Modul selbst angelegt hat. Alles muss zutreffen:
 * 1. Die zufällige Kennung, die vor dem Anlegen gespeichert wurde, steht auch am Server in Pelican.
 * 2. Die ID in Pelican ist die gespeicherte.
 * 3. Der Server ist nicht zugleich als eigener Server in PluginSync eingetragen.
 * Gibt den Grund zurück, der gegen das Löschen spricht.
 */
export function refuseDelete(
  row: { external_id: string; panel_id: number | null },
  server: PanelServerIdentity,
  managedIds: string[],
): string | null {
  if (!row.external_id.startsWith(EXTERNAL_PREFIX) || row.external_id.length <= EXTERNAL_PREFIX.length) {
    return "gespeicherte Kennung ist ungültig";
  }
  if (server.external_id !== row.external_id) return "Kennung am Server stimmt nicht mit der gespeicherten überein";
  if (row.panel_id !== null && row.panel_id !== server.id) return "ID des Servers stimmt nicht mit der gespeicherten überein";
  if (managedIds.includes(server.identifier)) return "Server ist als eigener Server eingetragen";
  return null;
}
