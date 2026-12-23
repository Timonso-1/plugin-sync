"use client";

import { useActionState, type ReactNode } from "react";
import type { FormState } from "@/app/actions";
import { SubmitButton } from "./submit-button";

/** Button für eine einzelne Server Action, zeigt deren Ergebnis direkt daneben an. */
export function ActionButton({
  action,
  children,
  ...button
}: {
  action: (previous: FormState) => Promise<FormState>;
  children: ReactNode;
  variant?: "primary" | "secondary" | "ghost";
  pendingLabel?: string;
  confirm?: string;
  title?: string;
}) {
  const [state, submit] = useActionState<FormState>(action, null);
  return (
    <form action={submit} className="action-button">
      {state?.error && (
        <span role="alert" className="text-danger small">
          {state.error}
        </span>
      )}
      {state?.ok && (
        <span role="status" className="muted small">
          {state.ok}
        </span>
      )}
      <SubmitButton size="sm" {...button}>
        {children}
      </SubmitButton>
    </form>
  );
}
