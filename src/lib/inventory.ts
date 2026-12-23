import { createHash } from "node:crypto";
import { deleteJarCache, readJarCache, writeJarCache, type ServerRow } from "./db";
import { readPluginMeta, type PluginMeta } from "./jar";
import { downloadFile, listFiles, type PelicanFile } from "./pelican";
import { mapLimit } from "./util";

export interface InstalledJar {
  file: PelicanFile;
  /** null, wenn die JAR keine lesbare Plugin-Beschreibung hat. */
  meta: PluginMeta | null;
}

/** Gleichzeitige Downloads pro Server. JARs liegen dabei komplett im Speicher. */
const PARALLEL_DOWNLOADS = 3;

export function joinPath(directory: string, name: string): string {
  return `${directory.replace(/\/+$/, "")}/${name}`;
}

const hashPath = (path: string) => createHash("sha256").update(path).digest("hex");

export async function listJars(server: ServerRow): Promise<PelicanFile[]> {
  const files = await listFiles(server.pelican_id, server.plugin_dir);
  return files.filter((file) => file.is_file && file.name.toLowerCase().endsWith(".jar"));
}

/** Alle JARs im Plugin-Ordner samt Name und Version. Unveränderte Dateien kommen aus dem Cache. */
export async function readInstalled(server: ServerRow): Promise<InstalledJar[]> {
  const files = await listJars(server);
  const cache = new Map((await readJarCache(server.id)).map((row) => [row.path_hash, row]));

  const installed = await mapLimit(files, PARALLEL_DOWNLOADS, async (file) => {
    const path = joinPath(server.plugin_dir, file.name);
    const pathHash = hashPath(path);
    const fingerprint = `${file.size}:${file.modified_at}`;

    const cached = cache.get(pathHash);
    cache.delete(pathHash);
    if (cached?.fingerprint === fingerprint) return { file, meta: JSON.parse(cached.meta) as PluginMeta | null };

    const meta = await readPluginMeta(await downloadFile(server.pelican_id, path));
    await writeJarCache(server.id, { path_hash: pathHash, fingerprint, meta: JSON.stringify(meta) });
    return { file, meta };
  });

  // Übrig sind nur Einträge zu Dateien, die es nicht mehr gibt
  await deleteJarCache(server.id, [...cache.keys()]);
  return installed;
}
