"use client";

import { Trash2 } from "@/components/icons";
import { useActionState } from "react";
import { removeInstalled, type FormState } from "@/app/actions";
import { SubmitButton } from "@/components/submit-button";

export default function RemoveForm({ plugin, servers }: { plugin: string; servers: { id: number; name: string }[] }) {
  const [state, action] = useActionState<FormState, FormData>(removeInstalled.bind(null, plugin), null);

  return (
    <details className="edit remove">
      <summary title={`${plugin} entfernen`}>
        <Trash2 size={14} />
        <span className="sr-only">{plugin} entfernen</span>
      </summary>
      <form action={action} className="chip-form">
        {servers.map((server) => (
          <label key={server.id} className="chip">
            <input type="checkbox" name="servers" value={server.id} />
            <span>{server.name}</span>
          </label>
        ))}
        <SubmitButton
          size="sm"
          variant="danger"
          pendingLabel="Entferne..."
          confirm={`${plugin} von den ausgewählten Servern entfernen? Laufende Server starten neu, sofern das dort eingeschaltet ist. Plugins, die ${plugin} brauchen, laden danach nicht mehr.`}
        >
          Entfernen
        </SubmitButton>
        {state && <span className={state.error ? "text-danger small" : "muted small"}>{state.error ?? state.ok}</span>}
      </form>
    </details>
  );
}
