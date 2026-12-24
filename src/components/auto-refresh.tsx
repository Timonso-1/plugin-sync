"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Lädt die Serverdaten der Seite neu, solange der Worker etwas zu tun hat. */
export function AutoRefresh({ active, everyMs = 4_000 }: { active: boolean; everyMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, everyMs);
    return () => clearInterval(timer);
  }, [active, everyMs, router]);
  return null;
}
