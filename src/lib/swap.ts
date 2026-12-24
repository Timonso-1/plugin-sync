import type { ServerRow } from "./db";
import { deleteFiles, listFiles, moveFiles, type PelicanFile } from "./pelican";
import { errorMessage } from "./util";

/** Liegt außerhalb des Plugin-Ordners, damit Paper und Velocity die Dateien nicht laden. */
export const BACKUP_DIR = ".pluginsync-backups";

export const relativePath = (path: string) => path.replace(/^\/+/, "");
export const backupPath = (name: string) => `${BACKUP_DIR}/${name}`;

export function joinPath(directory: string, name: string): string {
  return `${directory.replace(/\/+$/, "")}/${name}`;
}

let backupCounter = 0;
/** Eindeutig und kurz genug für die üblichen 255 Zeichen eines Dateinamens. */
export function backupNameFor(fileName: string): string {
  backupCounter = (backupCounter + 1) % 1000;
  const unique = `${Date.now()}-${process.pid % 10_000}-${String(backupCounter).padStart(3, "0")}`;
  return `${unique}-${fileName.slice(-190)}`;
}

export interface Swap {
  directory: string;
  /** Dateien, die verschwinden sollen. Sie landen im Backup-Ordner. */
  remove: string[];
  /** Neue Datei. Fehlt sie, wird nur entfernt. */
  add?: {
    fileName: string;
    size?: number;
    /** Legt die Datei im Ordner ab. */
    place(): Promise<void>;
    /** Entfernt sie dort wieder, wenn der Tausch scheitert. */
    discard(): Promise<void>;
  };
}

export interface MovedFile {
  fileName: string;
  backupName: string;
}

/**
 * Tauscht Dateien so aus, dass bei einem Fehler der alte Stand wieder da ist:
 * alte Dateien ins Backup verschieben, neue Datei ablegen, Ergebnis prüfen.
 * Der Aufrufer muss die Sperre des Servers halten.
 */
export async function swapFiles(server: ServerRow, swap: Swap): Promise<MovedFile[]> {
  const moved = swap.remove.map((fileName) => ({ fileName, backupName: backupNameFor(fileName) }));
  const inDirectory = (name: string) => relativePath(joinPath(swap.directory, name));

  try {
    if (moved.length) {
      await moveFiles(
        server.pelican_id,
        moved.map(({ fileName, backupName }) => ({ from: inDirectory(fileName), to: backupPath(backupName) })),
      );
      const saved = await listBackupFiles(server);
      const unsaved = moved.filter(({ backupName }) => !saved.has(backupName));
      if (unsaved.length) throw new Error(`${unsaved.map((file) => file.fileName).join(", ")} konnte nicht gesichert werden`);
    }
    if (swap.add) {
      const { fileName, size, place } = swap.add;
      await place();
      const placed = (await filesIn(server, swap.directory)).find((file) => file.name === fileName);
      if (!placed) throw new Error(`${fileName} fehlt nach dem Ablegen auf dem Server`);
      if (size !== undefined && placed.size !== size) {
        throw new Error(`${fileName} ist unvollständig (${placed.size} statt ${size} Bytes)`);
      }
    }
    return moved;
  } catch (error) {
    const problem = await undo(server, swap, moved);
    throw new Error(problem ? `${errorMessage(error)}. ${problem}` : errorMessage(error));
  }
}

/** Für swapFiles: Neue Datei, die schon im Backup-Ordner liegt. */
export function fromBackup(server: ServerRow, directory: string, backupName: string, fileName: string): Swap["add"] {
  const stored = backupPath(backupName);
  const target = relativePath(joinPath(directory, fileName));
  return {
    fileName,
    place: () => moveFiles(server.pelican_id, [{ from: stored, to: target }]),
    discard: () => moveFiles(server.pelican_id, [{ from: target, to: stored }]),
  };
}

async function filesIn(server: ServerRow, directory: string): Promise<PelicanFile[]> {
  return (await listFiles(server.pelican_id, directory)).filter((file) => file.is_file);
}

/** Stellt den Zustand vor dem Tausch her. Gibt eine Meldung zurück, falls das nicht vollständig gelang. */
async function undo(server: ServerRow, swap: Swap, moved: MovedFile[]): Promise<string | null> {
  const names = async () => new Set((await filesIn(server, swap.directory)).map((file) => file.name));
  const added = swap.add?.fileName;
  try {
    const saved = moved.length ? await listBackupFiles(server) : new Set<string>();
    const toRestore = moved.filter(({ backupName }) => saved.has(backupName));

    // Trägt eine nie verschobene alte Datei denselben Namen, ist sie das Original und muss bleiben
    const isOriginal = moved.some((file) => file.fileName === added && !toRestore.includes(file));
    if (swap.add && !isOriginal) {
      const { fileName, discard } = swap.add;
      // Scheitert das Entfernen, soll die alte Version trotzdem zurückkommen. Die Endkontrolle unten meldet Reste.
      await names()
        .then((present) => (present.has(fileName) ? discard() : undefined))
        .catch((error) => console.error(`[swap] ${fileName} auf ${server.name} nicht entfernt:`, error));
    }

    if (toRestore.length) {
      await moveFiles(
        server.pelican_id,
        toRestore.map(({ fileName, backupName }) => ({
          from: backupPath(backupName),
          to: relativePath(joinPath(swap.directory, fileName)),
        })),
      );
    }
    const present = await names();
    const lost = moved.filter(({ fileName }) => !present.has(fileName));
    if (lost.length) {
      return `Alte Version nicht wiederhergestellt, sie liegt unter ${lost.map(({ backupName }) => backupPath(backupName)).join(", ")}`;
    }
    const isLeftover = added !== undefined && present.has(added) && !moved.some(({ fileName }) => fileName === added);
    return isLeftover ? `${added} liegt noch unvollständig auf dem Server` : null;
  } catch (error) {
    if (!moved.length) return `Aufräumen fehlgeschlagen (${errorMessage(error)})`;
    const paths = moved.map(({ backupName }) => backupPath(backupName)).join(", ");
    return `Wiederherstellen der alten Version fehlgeschlagen (${errorMessage(error)}), mögliche Ablage: ${paths}`;
  }
}

/** Fragt zuerst das Wurzelverzeichnis ab, weil der Ordner vor dem ersten Backup nicht existiert. */
export async function listBackupFiles(server: ServerRow): Promise<Set<string>> {
  const root = await listFiles(server.pelican_id, "/");
  if (!root.some((file) => !file.is_file && file.name === BACKUP_DIR)) return new Set();
  return new Set((await listFiles(server.pelican_id, `/${BACKUP_DIR}`)).map((file) => file.name));
}

export async function deleteBackupFiles(server: ServerRow, names: string[]): Promise<void> {
  if (names.length) await deleteFiles(server.pelican_id, `/${BACKUP_DIR}`, names);
}
