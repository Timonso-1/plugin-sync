"use client";

import { Pencil } from "@/components/icons";
import { useActionState } from "react";
import { editPlugin, type FormState } from "@/app/actions";
import { SubmitButton } from "@/components/submit-button";
import { Alert } from "@/components/ui";
import type { PluginRow } from "@/lib/db";
import PluginFields from "./plugin-fields";

export default function EditPluginForm({ plugin }: { plugin: PluginRow }) {
  const [state, action] = useActionState<FormState, FormData>(editPlugin.bind(null, plugin.id), null);

  return (
    <details className="edit">
      <summary>
        <Pencil size={13} /> Quelle bearbeiten
      </summary>
      <form action={action} className="form edit-body">
        <PluginFields values={plugin} />
        {state?.error && <Alert tone="danger">{state.error}</Alert>}
        {state?.ok && <Alert tone="success">{state.ok}</Alert>}
        <SubmitButton size="sm" pendingLabel="Speichere...">
          Speichern
        </SubmitButton>
      </form>
    </details>
  );
}
