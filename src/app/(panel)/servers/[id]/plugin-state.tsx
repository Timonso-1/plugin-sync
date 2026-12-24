import { Badge, type Tone } from "@/components/ui";
import type { PluginInfo, PluginState } from "@/lib/plugin-health";

const STATES: Record<PluginState, { label: string; tone: Tone } | null> = {
  failed: { label: "Lädt nicht", tone: "danger" },
  duplicate: { label: "Doppelt vorhanden", tone: "danger" },
  unreadable: { label: "Kein Plugin erkannt", tone: "warning" },
  update: { label: "Update", tone: "info" },
  current: { label: "Aktuell", tone: "success" },
  unchecked: { label: "Noch nicht geprüft", tone: "neutral" },
  missing: { label: "Noch nicht verteilt", tone: "neutral" },
  unwatched: null,
};

export function PluginStateBadge({ info }: { info: PluginInfo }) {
  const state = STATES[info.state];
  if (!state) return <span className="faint">Updates von Hand</span>;
  return <Badge tone={state.tone}>{info.state === "update" ? `Update auf ${info.detail}` : state.label}</Badge>;
}
