"use client";

import { Pencil } from "@/components/icons";
import { useActionState } from "react";
import { editServer, type FormState } from "@/app/actions";
import { SubmitButton } from "@/components/submit-button";
import { Alert } from "@/components/ui";
import type { ServerRow } from "@/lib/db";

export default function EditServerForm({ server }: { server: ServerRow }) {
  const [state, action] = useActionState<FormState, FormData>(editServer.bind(null, server.id), null);

  return (
    <details className="edit">
      <summary>
        <Pencil size={13} /> Bearbeiten
      </summary>
      <form action={action} className="form edit-body">
        <label className="field">
          <span>Name</span>
          <input name="name" required defaultValue={server.name} />
        </label>
        <label className="field">
          <span>Plugin-Ordner</span>
          <input name="plugin_dir" defaultValue={server.plugin_dir} className="mono" />
        </label>
        <label className="switch-row">
          <input type="checkbox" name="auto_restart" defaultChecked={Boolean(server.auto_restart)} className="switch" />
          <span>Nach Auto-Update und Rollback neu starten</span>
        </label>
        {state?.error && <Alert tone="danger">{state.error}</Alert>}
        {state?.ok && <Alert tone="success">{state.ok}</Alert>}
        <SubmitButton size="sm" pendingLabel="Speichere...">
          Speichern
        </SubmitButton>
      </form>
    </details>
  );
}
