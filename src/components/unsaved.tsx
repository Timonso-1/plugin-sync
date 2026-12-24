"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ConfirmDialog } from "./confirm-dialog";

/** Der Browser fragt nach, bevor der Tab geschlossen oder neu geladen wird. */
export function useWarnBeforeUnload(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [active]);
}

/** Fragt auch bei Links innerhalb des Panels nach, davon bekommt beforeunload nichts mit. */
export function UnsavedGuard({ active }: { active: boolean }) {
  const router = useRouter();
  const [target, setTarget] = useState<string | null>(null);
  useWarnBeforeUnload(active);

  useEffect(() => {
    if (!active) return;
    const onClick = (event: MouseEvent) => {
      const newTab = event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey;
      const link = event.target instanceof Element ? event.target.closest("a") : null;
      if (newTab || !link || link.target === "_blank" || link.origin !== location.origin) return;
      event.preventDefault();
      event.stopPropagation();
      setTarget(link.pathname + link.search);
    };
    // In der Capture-Phase, sonst hat der Link von Next schon navigiert
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [active]);

  if (target === null) return null;
  return (
    <ConfirmDialog
      title="Änderungen verwerfen?"
      text="Du hast noch nicht gespeichert. Wenn du die Seite verlässt, sind die Änderungen weg."
      label="Verwerfen"
      danger
      onClose={() => setTarget(null)}
      onConfirm={() => {
        setTarget(null);
        router.push(target);
      }}
    />
  );
}
