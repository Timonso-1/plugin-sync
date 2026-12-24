"use client";

import { Pencil } from "@/components/icons";
import { useActionState, type ReactNode } from "react";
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
        <Toggle name="auto_restart" checked={server.auto_restart}>
          Nach Auto-Update und Rollback neu starten
        </Toggle>
        <Toggle name="start_check" checked={server.start_check}>
          Start prüfen und bei Fehlern automatisch zurücksetzen
        </Toggle>
        <Toggle name="canary" checked={server.canary}>
          Testserver: automatische Updates hier zuerst, danach auf den anderen
        </Toggle>
        <Toggle name="only_empty" checked={server.only_empty}>
          Automatisch nur aktualisieren, wenn niemand online ist
        </Toggle>
        <div className="field-pair">
          <label className="field">
            <span>Auto-Updates ab</span>
            <input name="window_start" type="time" defaultValue={server.window_start ?? ""} />
          </label>
          <label className="field">
            <span>bis</span>
            <input name="window_end" type="time" defaultValue={server.window_end ?? ""} />
          </label>
        </div>
        <label className="field">
          <span>Adresse für die Spielerabfrage</span>
          <input
            name="ping_address"
            placeholder="10.0.0.5:25565"
            defaultValue={server.ping_address ?? ""}
            className="mono"
          />
          <small>Optional, sonst wird die Adresse aus Pelican genommen</small>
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

function Toggle({ name, checked, children }: { name: string; checked: number; children: ReactNode }) {
  return (
    <label className="switch-row">
      <input type="checkbox" name={name} defaultChecked={Boolean(checked)} className="switch" />
      <span>{children}</span>
    </label>
  );
}
