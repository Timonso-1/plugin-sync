"use client";

import { Plus } from "@/components/icons";
import { useActionState } from "react";
import { addPlugin, type FormState } from "@/app/actions";
import { SubmitButton } from "@/components/submit-button";
import { Alert, Card } from "@/components/ui";
import PluginFields from "./plugin-fields";

export default function AddPluginForm({ servers }: { servers: { id: number; name: string }[] }) {
  const [state, action] = useActionState<FormState, FormData>(addPlugin, null);

  return (
    <Card title="Plugin hinzufügen" subtitle="Wird beim nächsten Check automatisch deployt">
      <form action={action} className="form">
        <PluginFields />

        {servers.length > 0 && (
          <div className="field">
            <span>Server</span>
            <div className="chip-form">
              {servers.map((server) => (
                <label key={server.id} className="chip">
                  <input type="checkbox" name="servers" value={server.id} defaultChecked />
                  <span>{server.name}</span>
                </label>
              ))}
            </div>
          </div>
        )}

        <label className="switch-row">
          <input type="checkbox" name="auto_update" defaultChecked className="switch" />
          <span>Auto-Update aktiv</span>
        </label>

        {state?.error && <Alert tone="danger">{state.error}</Alert>}
        {state?.ok && <Alert tone="success">{state.ok}</Alert>}

        <SubmitButton pendingLabel="Speichere...">
          <Plus size={15} /> Hinzufügen
        </SubmitButton>
      </form>
    </Card>
  );
}
