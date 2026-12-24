"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { FormState } from "@/app/actions";
import { Check, TriangleAlert, X } from "./icons";

type ToastTone = "success" | "danger";
type Show = (tone: ToastTone, text: string) => void;

const ToastContext = createContext<Show>(() => undefined);
/** Fehler bleiben länger stehen, damit man sie lesen kann. */
const VISIBLE_MS: Record<ToastTone, number> = { success: 5_000, danger: 15_000 };
const MAX_TOASTS = 4;

export const useToast = () => useContext(ToastContext);

/** Zeigt das Ergebnis einer Server Action als Meldung. */
export function useResultToast() {
  const toast = useToast();
  return useCallback(
    (result: FormState) => {
      if (result?.error) toast("danger", result.error);
      else if (result?.ok) toast("success", result.ok);
    },
    [toast],
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<{ id: number; tone: ToastTone; text: string }[]>([]);
  const nextId = useRef(0);
  const stack = useRef<HTMLDivElement>(null);
  const dismiss = (id: number) => setToasts((current) => current.filter((toast) => toast.id !== id));

  const show = useCallback<Show>((tone, text) => {
    const id = nextId.current++;
    setToasts((current) => [...current.slice(1 - MAX_TOASTS), { id, tone, text }]);
    setTimeout(() => dismiss(id), VISIBLE_MS[tone]);
  }, []);

  // Als Popover liegen Meldungen auch über einem offenen Dialog. Erneutes Zeigen holt sie wieder nach oben.
  useEffect(() => {
    stack.current?.hidePopover();
    if (toasts.length) stack.current?.showPopover();
  }, [toasts]);

  return (
    <ToastContext value={show}>
      {children}
      <div ref={stack} popover="manual" className="toasts" role="status" aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast toast-${toast.tone}`}>
            {toast.tone === "success" ? <Check size={16} /> : <TriangleAlert size={16} />}
            <span>{toast.text}</span>
            <button type="button" className="icon-btn" aria-label="Meldung schließen" onClick={() => dismiss(toast.id)}>
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext>
  );
}
