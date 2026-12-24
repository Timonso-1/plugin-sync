import type { JobStatus } from "@/lib/jobs";
import { Badge, type Tone } from "./ui";

const STATUS: Record<JobStatus, { tone: Tone; label: string }> = {
  queued: { tone: "neutral", label: "Wartet" },
  running: { tone: "info", label: "Läuft" },
  success: { tone: "success", label: "Fertig" },
  error: { tone: "danger", label: "Fehler" },
};

export function JobBadge({ status }: { status: JobStatus }) {
  return <Badge tone={STATUS[status].tone}>{STATUS[status].label}</Badge>;
}
