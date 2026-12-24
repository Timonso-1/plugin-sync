"use client";

import { saveUpdaterSettings } from "@/app/module-actions";
import { Toggle } from "@/components/fields";
import type { ServerUpdaterConfig } from "@/modules/server-updater/config";
import SettingsForm from "./settings-form";

export default function UpdaterForm({ config }: { config: ServerUpdaterConfig }) {
  return (
    <SettingsForm
      title="Server-Updater"
      subtitle="Hält Paper und Velocity aktuell. Vorher gibt es ein Backup, und startet der Server nicht mehr, kommt es zurück."
      action={saveUpdaterSettings}
    >
      <Toggle name="enabled" checked={config.enabled}>
        Eingeschaltet
      </Toggle>
      <Toggle name="allow_unstable" checked={config.allowUnstable}>
        Auch unfertige Builds nehmen (Alpha und Beta)
      </Toggle>
    </SettingsForm>
  );
}
