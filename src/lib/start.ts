import { serverStatus } from "./pelican";
import { sleep, startTimeoutMs, timing } from "./timing";

export type StartOutcome = "ok" | "crashed" | "timeout";

/** Wann der laufende Container gestartet ist. null, wenn er nicht läuft. */
export function startedAt(status: { state: string; uptime: number }): number | null {
  return status.state === "running" && status.uptime > 0 ? Date.now() - status.uptime : null;
}

/**
 * Wartet, bis der Server nach dem Zeitpunkt since neu gestartet ist und läuft.
 * Die Laufzeit entscheidet, denn direkt nach dem Neustart-Befehl meldet Pelican noch den alten Lauf als "running".
 */
export async function waitForStart(server: string, since: number, checkpoint: () => void = () => undefined): Promise<StartOutcome> {
  const deadline = Date.now() + startTimeoutMs();
  let offlineSince: number | null = null;
  while (Date.now() < deadline) {
    checkpoint();
    // Einzelne Aussetzer des Panels sind kein Beleg für einen Absturz
    const status = await serverStatus(server).catch(() => null);
    if (status) {
      const start = startedAt(status);
      // Datenbankzeiten sind auf Sekunden gerundet
      if (start !== null && start >= since - 1000) return "ok";
      if (status.state === "offline" || status.state === "stopped") {
        offlineSince ??= Date.now();
        if (Date.now() - offlineSince > timing.offlineGraceMs) return "crashed";
      } else offlineSince = null;
    }
    await sleep(timing.pollMs);
  }
  return "timeout";
}

/** Wartet auf das Herunterfahren. */
export async function waitForStop(server: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const status = await serverStatus(server).catch(() => null);
    if (status?.state === "offline" || status?.state === "stopped") return true;
    await sleep(timing.pollMs);
  }
  return false;
}
