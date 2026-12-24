"use client";

import { useActionState } from "react";
import type { FormState } from "@/app/actions";
import { configureSoftware } from "@/app/module-actions";
import { Pencil } from "@/components/icons";
import { SubmitButton } from "@/components/submit-button";
import { Alert } from "@/components/ui";

export default function SoftwareForm(props: { serverId: number; project: string; jarName: string; autoUpdate: boolean }) {
  const [state, action] = useActionState<FormState, FormData>(configureSoftware.bind(null, props.serverId), null);
  return (
    <details className="edit">
      <summary>
        <Pencil size={13} /> Einrichten
      </summary>
      <form action={action} className="form edit-body">
        <div className="field-pair">
          <label className="field">
            <span>Software</span>
            <select key={props.project} name="project" defaultValue={props.project}>
              <option value="">Nicht überwachen</option>
              <option value="paper">Paper</option>
              <option value="velocity">Velocity</option>
            </select>
          </label>
          <label className="field">
            <span>JAR im Hauptordner</span>
            <input name="jar_name" defaultValue={props.jarName} className="mono" />
          </label>
        </div>
        <label className="switch-row">
          <input type="checkbox" name="auto_update" defaultChecked={props.autoUpdate} className="switch" />
          <span>Neue Builds derselben Version automatisch installieren</span>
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
