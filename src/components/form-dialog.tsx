"use client";

import { useState, useTransition, type FormEvent, type ReactNode } from "react";
import type { FormState } from "@/app/actions";
import { Dialog } from "./dialog";
import { LoaderCircle } from "./icons";
import { useToast } from "./toast";
import { Alert } from "./ui";
import { useWarnBeforeUnload } from "./unsaved";

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "menu";

/** Button, der ein Formular im Dialog öffnet. Nach dem Speichern schließt es sich, bei Fehlern bleiben die Eingaben stehen. */
export function FormDialog({
  trigger,
  triggerVariant = "secondary",
  triggerSize = "sm",
  triggerTitle,
  title,
  description,
  size,
  action,
  submitLabel = "Speichern",
  pendingLabel = "Speichere...",
  danger,
  children,
}: {
  trigger: ReactNode;
  triggerVariant?: ButtonVariant;
  triggerSize?: "sm" | "md";
  /** Pflicht, wenn der Button nur ein Icon zeigt. */
  triggerTitle?: string;
  title: ReactNode;
  description?: ReactNode;
  size?: "lg";
  action: (previous: FormState, form: FormData) => Promise<FormState>;
  submitLabel?: string;
  pendingLabel?: string;
  danger?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={`btn btn-${triggerVariant}${triggerSize === "sm" ? " btn-sm" : ""}`}
        title={triggerTitle}
        aria-label={triggerTitle}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {trigger}
      </button>
      {open && (
        <OpenForm {...{ title, description, size, action, submitLabel, pendingLabel, danger }} onClose={() => setOpen(false)}>
          {children}
        </OpenForm>
      )}
    </>
  );
}

function OpenForm({
  title,
  description,
  size,
  action,
  submitLabel,
  pendingLabel,
  danger,
  onClose,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  size?: "lg";
  action: (previous: FormState, form: FormData) => Promise<FormState>;
  submitLabel: string;
  pendingLabel: string;
  danger?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [asking, setAsking] = useState(false);
  useWarnBeforeUnload(dirty);

  // Kein action-Attribut: React würde die Felder auch nach einem Fehler zurücksetzen
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError(null);
    startTransition(async () => {
      const result = await action(null, form);
      if (result?.error) {
        setError(result.error);
        return;
      }
      if (result?.ok) toast("success", result.ok);
      onClose();
    });
  };

  return (
    <Dialog
      title={title}
      description={description}
      size={size}
      locked={pending}
      onClose={() => (dirty && !asking ? setAsking(true) : onClose())}
    >
      <form className="dialog-form" onSubmit={submit} onChange={() => setDirty(true)}>
        <div className="dialog-body form">
          {children}
          {error && <Alert tone="danger">{error}</Alert>}
        </div>
        {asking ? (
          <footer className="dialog-footer" role="alert">
            <span className="dialog-question">Änderungen verwerfen?</span>
            <button type="button" className="btn btn-secondary" onClick={() => setAsking(false)}>
              Weiter bearbeiten
            </button>
            <button type="button" className="btn btn-danger" onClick={onClose}>
              Verwerfen
            </button>
          </footer>
        ) : (
          <footer className="dialog-footer">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={pending}
              onClick={() => (dirty ? setAsking(true) : onClose())}
            >
              Abbrechen
            </button>
            <button type="submit" className={`btn btn-${danger ? "danger" : "primary"}`} disabled={pending}>
              {pending && <LoaderCircle size={14} className="spin" />}
              {pending ? pendingLabel : submitLabel}
            </button>
          </footer>
        )}
      </form>
    </Dialog>
  );
}
