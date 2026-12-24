"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { StartCheckState } from "@/app/api/servers/[id]/start-check/route";
import { CircleCheck, LoaderCircle, TriangleAlert } from "@/components/icons";

const EVERY_MS = 3_000;
/** Ab hier wartet die Aufgabe ungewöhnlich lange auf den Worker. */
const SLOW_AFTER_MS = 60_000;

/** Verfolgt die Startprüfung eines Servers, bis ein Ergebnis da ist. */
export function StartCheck({
  serverId,
  jobId,
  onReverted,
}: {
  serverId: number;
  jobId: number;
  /** Muss stabil sein, etwa ein setState. */
  onReverted: (reverted: StartCheckState["reverted"]) => void;
}) {
  const router = useRouter();
  const [state, setState] = useState<StartCheckState | null>(null);
  const [slow, setSlow] = useState(false);
  const [lost, setLost] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const begin = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const response = await fetch(`/api/servers/${serverId}/start-check?job=${jobId}`, { signal: controller.signal, cache: "no-store" });
        if (response.status === 401 || response.status === 404) return setLost(true);
        if (response.ok) {
          const next = (await response.json()) as StartCheckState;
          setState(next);
          setSlow(next.status === "queued" && Date.now() - begin > SLOW_AFTER_MS);
          if (next.verdict) {
            onReverted(next.reverted);
            return router.refresh();
          }
        }
      } catch {
        if (controller.signal.aborted) return;
      }
      timer = setTimeout(poll, EVERY_MS);
    };
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [serverId, jobId, router, onReverted]);

  if (lost) return <p className="muted small">Der Stand der Startprüfung ist nicht mehr abrufbar.</p>;
  if (state?.verdict === "clean") {
    return (
      <p className="check-line text-success" role="status">
        <CircleCheck size={15} /> Server läuft, alle Plugins geladen
      </p>
    );
  }
  if (state?.verdict) {
    const text = state.verdict === "reverted" ? "Start fehlgeschlagen, betroffene Plugins werden unten genannt" : "Startprüfung ohne klares Ergebnis";
    return (
      <div role="status">
        <p className={`check-line ${state.verdict === "reverted" ? "text-danger" : "text-warning"}`}>
          <TriangleAlert size={15} /> {text}
        </p>
        {state.message && <p className="muted small">{state.message}</p>}
      </div>
    );
  }
  return (
    <p className="check-line muted" role="status">
      <LoaderCircle size={15} className="spin" />
      {slow
        ? "Die Startprüfung hat noch nicht begonnen. Läuft der Worker?"
        : "Server startet neu, die Startprüfung läuft. Lädt ein Plugin nicht, kommt die alte Version zurück."}
    </p>
  );
}
