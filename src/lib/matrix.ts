import type { InstalledJar } from "./inventory";

export interface MatrixRow {
  name: string;
  /** Pro Server-ID die gefundenen Versionen. Mehr als eine bedeutet doppelt installiert. */
  versions: Map<number, string[]>;
  state: "same" | "different" | "partial" | "duplicate";
}

/** Stellt die installierten Plugins mehrerer Server gegenüber. JARs ohne Beschreibung laufen unter ihrem Dateinamen. */
export function buildMatrix(servers: { id: number; jars: InstalledJar[] }[]): MatrixRow[] {
  const rows = new Map<string, Omit<MatrixRow, "state">>();
  for (const { id, jars } of servers) {
    for (const { file, meta } of jars) {
      const name = meta?.name ?? file.name;
      const key = name.toLowerCase();
      const row = rows.get(key) ?? { name, versions: new Map<number, string[]>() };
      row.versions.set(id, [...(row.versions.get(id) ?? []), meta?.version ?? "?"]);
      rows.set(key, row);
    }
  }

  return [...rows.values()]
    .map((row): MatrixRow => {
      const lists = [...row.versions.values()];
      let state: MatrixRow["state"] = "same";
      if (lists.some((versions) => versions.length > 1)) state = "duplicate";
      else if (new Set(lists.flat()).size > 1) state = "different";
      else if (lists.length < servers.length) state = "partial";
      return { ...row, state };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "de"));
}
