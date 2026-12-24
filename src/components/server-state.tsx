import { serverStatus } from "@/lib/pelican";
import { Suspense } from "react";
import { Badge } from "./ui";

const STATES: Record<string, { tone: "success" | "warning" | "neutral"; label: string }> = {
  running: { tone: "success", label: "Läuft" },
  starting: { tone: "warning", label: "Startet" },
  stopping: { tone: "warning", label: "Stoppt" },
  offline: { tone: "neutral", label: "Offline" },
};

/** Fragt Pelican, ohne die Seite aufzuhalten. */
export function ServerState({ pelicanId }: { pelicanId: string }) {
  return (
    <Suspense fallback={<Badge>Status...</Badge>}>
      <State pelicanId={pelicanId} />
    </Suspense>
  );
}

async function State({ pelicanId }: { pelicanId: string }) {
  const state = await serverStatus(pelicanId).then(
    (status) => status.state,
    () => null,
  );
  if (state === null) return <Badge tone="danger">Nicht erreichbar</Badge>;
  const { tone, label } = STATES[state] ?? { tone: "neutral" as const, label: state };
  return <Badge tone={tone}>{label}</Badge>;
}
