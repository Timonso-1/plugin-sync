"use client";

import { useState, type ReactNode } from "react";
import { Dialog } from "./dialog";

export interface Confirm {
  title: string;
  text: ReactNode;
  /** Beschriftung des Buttons, der es ausführt. */
  label: string;
  danger?: boolean;
  /** Breiterer Dialog für längere Texte. */
  size?: "lg";
  /** Muss abgetippt werden. Für Schritte, die sich kaum rückgängig machen lassen. */
  typeToConfirm?: string;
}

export function ConfirmDialog({
  title,
  text,
  label,
  danger,
  size,
  typeToConfirm,
  onConfirm,
  onClose,
}: Confirm & { onConfirm: () => void; onClose: () => void }) {
  const [typed, setTyped] = useState("");
  const blocked = typeToConfirm !== undefined && typed.trim() !== typeToConfirm;

  return (
    <Dialog title={title} size={size} onClose={onClose}>
      <div className="dialog-body">
        <div className="dialog-text">{text}</div>
        {typeToConfirm !== undefined && (
          <label className="field">
            <span>
              Zur Bestätigung <b className="mono">{typeToConfirm}</b> eingeben
            </span>
            <input
              value={typed}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setTyped(event.target.value)}
              // Der Dialog kann in einem Formular stehen, Enter würde es ohne Bestätigung abschicken
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                if (!blocked) onConfirm();
              }}
            />
          </label>
        )}
      </div>
      <footer className="dialog-footer">
        <button type="button" className="btn btn-secondary" onClick={onClose} data-autofocus={typeToConfirm ? undefined : ""}>
          Abbrechen
        </button>
        <button type="button" className={`btn btn-${danger ? "danger" : "primary"}`} disabled={blocked} onClick={onConfirm}>
          {label}
        </button>
      </footer>
    </Dialog>
  );
}
