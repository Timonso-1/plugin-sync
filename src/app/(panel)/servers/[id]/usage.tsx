"use client";

import { useEffect, useState } from "react";
import { Meter } from "@/components/meter";
import { Badge, Card } from "@/components/ui";
import type { ServerDetails, ServerStatus } from "@/lib/pelican";
import { formatBytes, formatDuration, formatPercent, MB } from "@/lib/util";

const EVERY_MS = 5_000;

/** Auslastung mit laufend frischen Werten, solange der Tab sichtbar ist. */
export default function Usage({
  serverId,
  initial,
  limits,
}: {
  serverId: number;
  initial: ServerStatus;
  limits: ServerDetails["limits"] | null;
}) {
  const [status, setStatus] = useState(initial);
  const [stale, setStale] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setInterval(async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const response = await fetch(`/api/servers/${serverId}/live`, { signal: controller.signal, cache: "no-store" });
        if (response.ok) setStatus((await response.json()) as ServerStatus);
        setStale(!response.ok);
      } catch {
        if (!controller.signal.aborted) setStale(true);
      }
    }, EVERY_MS);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [serverId]);

  const online = status.state !== "offline";
  return (
    <Card
      title="Auslastung"
      subtitle={online && status.uptime > 0 ? `Läuft seit ${formatDuration(status.uptime)}` : "Der Server läuft nicht"}
      action={stale ? <Badge tone="warning">Nicht aktuell</Badge> : online && <Badge tone="success">Live</Badge>}
    >
      <div className="meters">
        <Meter
          label="CPU"
          value={status.cpuPercent}
          max={limits?.cpuPercent ?? 0}
          format={formatPercent}
        />
        <Meter label="Arbeitsspeicher" value={status.memoryBytes} max={(limits?.memoryMb ?? 0) * MB} format={formatBytes} />
        <Meter label="Speicherplatz" value={status.diskBytes} max={(limits?.diskMb ?? 0) * MB} format={formatBytes} />
      </div>
    </Card>
  );
}
