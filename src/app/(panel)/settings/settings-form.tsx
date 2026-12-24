"use client";

import { useState, useTransition, type FormEvent, type ReactNode } from "react";
import type { FormState } from "@/app/actions";
import { LoaderCircle } from "@/components/icons";
import { useToast } from "@/components/toast";
import { Alert, Card } from "@/components/ui";
import { UnsavedGuard } from "@/components/unsaved";

/** Karte mit Einstellungen: warnt vor ungespeicherten Änderungen und behält Eingaben bei Fehlern. */
export default function SettingsForm({
  title,
  subtitle,
  action,
  children,
}: {
  title: string;
  subtitle: string;
  action: (previous: FormState, form: FormData) => Promise<FormState>;
  children: ReactNode;
}) {
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [pending, startTransition] = useTransition();

  // Kein action-Attribut: React würde die vielen Felder auch nach einem Fehler zurücksetzen
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError(null);
    startTransition(async () => {
      const result = await action(null, form);
      if (result?.error) return setError(result.error);
      setDirty(false);
      if (result?.ok) toast("success", result.ok);
    });
  };

  return (
    <Card title={title} subtitle={subtitle}>
      <UnsavedGuard active={dirty} />
      <form onSubmit={submit} onChange={() => setDirty(true)} className="form">
        {children}
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="form-footer">
          <button type="submit" className="btn btn-primary btn-sm" disabled={pending || !dirty}>
            {pending && <LoaderCircle size={14} className="spin" />} Speichern
          </button>
          {dirty && <span className="muted small">Nicht gespeicherte Änderungen</span>}
        </div>
      </form>
    </Card>
  );
}
