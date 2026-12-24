import type { Pool, RowDataPacket } from "mysql2/promise";
import { createPool, lockName } from "./database";

// Eigener Pool: Gehaltene Sperren belegen je eine Verbindung und dürfen den Abfragen keine wegnehmen
const globalForLocks = globalThis as unknown as { pluginSyncLockPool?: Pool };
const lockPool = () => (globalForLocks.pluginSyncLockPool ??= createPool(20));

export class LockTimeoutError extends Error {
  override name = "LockTimeoutError";
}

/**
 * Führt Arbeiten mit demselben Schlüssel nacheinander aus, auch über Prozesse hinweg.
 * Panel und Worker ändern Dateien auf denselben Servern. Stirbt ein Prozess, gibt MySQL die Sperre frei.
 */
export async function withLock<T>(key: string, work: () => Promise<T>, waitSeconds = 60): Promise<T> {
  const connection = await lockPool().getConnection();
  const name = lockName(key);
  let healthy = false;
  try {
    const [[row]] = await connection.query<RowDataPacket[]>("SELECT GET_LOCK(?, ?) AS ok", [name, waitSeconds]);
    if (Number(row.ok) !== 1) {
      healthy = true;
      throw new LockTimeoutError("Auf diesem Server läuft gerade eine andere Aktion, bitte später erneut versuchen");
    }
    try {
      return await work();
    } finally {
      await connection.query("SELECT RELEASE_LOCK(?)", [name]).then(
        () => (healthy = true),
        () => undefined,
      );
    }
  } finally {
    // Eine Verbindung mit unklarem Zustand könnte die Sperre behalten, deshalb nicht in den Pool zurück
    if (healthy) connection.release();
    else connection.destroy();
  }
}

export const serverLock = (pelicanId: string) => `server:${pelicanId}`;
