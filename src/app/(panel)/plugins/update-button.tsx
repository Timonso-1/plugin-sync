"use client";

import { LoaderCircle, RefreshCw } from "@/components/icons";
import { useActionState } from "react";
import { checkUpdates, type FormState } from "@/app/actions";

export default function UpdateButton({ disabled }: { disabled?: boolean }) {
  const [state, action, pending] = useActionState<FormState>(checkUpdates, null);

  return (
    <form action={action} className="update-button">
      {state && (
        <span role="status" className={state.error ? "text-danger small" : "muted small"}>
          {state.error ?? state.ok}
        </span>
      )}
      <button type="submit" className="btn btn-secondary" disabled={pending || disabled}>
        {pending ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />}
        Jetzt auf Updates prüfen
      </button>
    </form>
  );
}
