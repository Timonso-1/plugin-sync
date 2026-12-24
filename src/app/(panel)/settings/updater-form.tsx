"use client";

import { useActionState } from "react";
import type { FormState } from "@/app/actions";
import { saveUpdaterSettings } from "@/app/module-actions";
import { SubmitButton } from "@/components/submit-button";
import { Alert, Card } from "@/components/ui";
import type { ServerUpdaterConfig } from "@/modules/server-updater/config";

export default function UpdaterForm({ config }: { config: ServerUpdaterConfig }) {
  const [state, action] = useActionState<FormState, FormData>(saveUpdaterSettings, null);
  return (
    <Card title="Server-Updater" subtitle="Neue Paper- und Velocity-Builds mit Backup, Testserver und Rollback">
      <form action={action} className="form">
        <label className="switch-row">
          <input type="checkbox" name="enabled" defaultChecked={config.enabled} className="switch" />
          <span>Modul eingeschaltet</span>
        </label>
        <label className="switch-row">
          <input type="checkbox" name="allow_unstable" defaultChecked={config.allowUnstable} className="switch" />
          <span>Auch Alpha- und Beta-Builds</span>
        </label>
        {state?.error && <Alert tone="danger">{state.error}</Alert>}
        {state?.ok && <Alert tone="success">{state.ok}</Alert>}
        <SubmitButton size="sm" pendingLabel="Speichere...">
          Speichern
        </SubmitButton>
      </form>
    </Card>
  );
}
