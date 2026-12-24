"use client";

import { saveUpdaterSettings } from "@/app/module-actions";
import { Toggle } from "@/components/fields";
import type { ServerUpdaterConfig } from "@/modules/server-updater/config";
import SettingsForm from "./settings-form";

export default function UpdaterForm({ config }: { config: ServerUpdaterConfig }) {
  return (
    <SettingsForm
      title="Server-Updater"
      subtitle="Neue Paper- und Velocity-Builds mit Backup, Testserver und Rollback"
      action={saveUpdaterSettings}
    >
      <Toggle name="enabled" checked={config.enabled}>
        Modul eingeschaltet
      </Toggle>
      <Toggle name="allow_unstable" checked={config.allowUnstable}>
        Auch Alpha- und Beta-Builds
      </Toggle>
    </SettingsForm>
  );
}
