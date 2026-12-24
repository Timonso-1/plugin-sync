/** Wartezeiten an einer Stelle, damit Tests sie verkürzen können. */
export const timing = {
  pollMs: 5_000,
  /** Nach "läuft" noch kurz warten, bis die letzten Zeilen im Log stehen. */
  settleMs: 5_000,
  /** So lange darf der Server beim Neustart aus sein, bevor er als abgestürzt gilt. */
  offlineGraceMs: 45_000,
};

export function startTimeoutMs(): number {
  const seconds = Number(process.env.START_TIMEOUT_SECONDS ?? 300);
  return (Number.isFinite(seconds) && seconds >= 30 ? seconds : 300) * 1000;
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
