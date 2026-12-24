"use client";

import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { X } from "./icons";

const FIRST_FIELD = "input:not([type=hidden]):not([type=checkbox]), select, textarea";

/**
 * Modaler Dialog, offen solange er gerendert wird. Das native <dialog> übernimmt Fokusfalle, Escape
 * und die Rückgabe des Fokus an den auslösenden Button.
 */
export function Dialog({
  title,
  description,
  size,
  locked,
  onClose,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  size?: "lg";
  /** Während etwas läuft, lässt sich der Dialog nicht schließen. */
  locked?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    // Kommt der Dialog aus einem Zeilenmenü, ist der Eintrag danach unsichtbar. Dann zurück zum Menü-Button.
    const menu = dialog.closest("[popover]");
    const opener = menu && document.querySelector<HTMLElement>(`[popovertarget="${CSS.escape(menu.id)}"]`);
    dialog.showModal();
    // Auf dem Handy würde ein fokussiertes Textfeld sofort die Tastatur öffnen
    const touch = window.matchMedia("(pointer: coarse)").matches;
    const target =
      dialog.querySelector<HTMLElement>("[data-autofocus]") ??
      (touch ? null : dialog.querySelector<HTMLElement>(FIRST_FIELD));
    (target ?? dialog).focus();
    return () => {
      dialog.close();
      opener?.focus();
    };
  }, []);

  const close = () => {
    if (!locked) onClose();
  };

  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      className={`dialog${size ? ` dialog-${size}` : ""}`}
      aria-labelledby={`${id}-title`}
      aria-describedby={description ? `${id}-text` : undefined}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      // mousedown statt click: Wer Text markiert und außerhalb loslässt, will nicht schließen
      onMouseDown={(event) => {
        if (event.target === ref.current) close();
      }}
    >
      <div className="dialog-panel">
        <header className="dialog-header">
          <div>
            <h2 id={`${id}-title`}>{title}</h2>
            {description && (
              <p id={`${id}-text`} className="muted">
                {description}
              </p>
            )}
          </div>
          <button type="button" className="icon-btn" aria-label="Schließen" onClick={close} disabled={locked}>
            <X size={16} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
