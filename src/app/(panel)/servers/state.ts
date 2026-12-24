import type { Tone } from "@/components/ui";
import type { ServerStatus } from "@/lib/pelican";

const STATES: Record<string, { label: string; tone: Tone }> = {
  running: { label: "Läuft", tone: "success" },
  starting: { label: "Startet", tone: "warning" },
  stopping: { label: "Stoppt", tone: "warning" },
  offline: { label: "Offline", tone: "neutral" },
};

export function describeState(status: Pick<ServerStatus, "state"> | null): { label: string; tone: Tone } {
  if (!status) return { label: "Nicht erreichbar", tone: "danger" };
  return STATES[status.state] ?? { label: status.state, tone: "neutral" };
}
