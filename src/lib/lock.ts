// Über globalThis, da Scheduler, Route Handler und Server Actions in getrennten Bundles laufen können
const globalForLocks = globalThis as unknown as { pluginSyncLocks?: Map<string, Promise<unknown>> };
const locks = (globalForLocks.pluginSyncLocks ??= new Map());

/** Führt Arbeiten mit demselben Schlüssel nacheinander aus, z. B. alle Dateiänderungen eines Servers. */
export async function withLock<T>(key: string, work: () => Promise<T>): Promise<T> {
  const previous = locks.get(key) ?? Promise.resolve();
  const current = previous.then(work, work);
  const settled = current.catch(() => undefined);
  locks.set(key, settled);
  try {
    return await current;
  } finally {
    if (locks.get(key) === settled) locks.delete(key);
  }
}
