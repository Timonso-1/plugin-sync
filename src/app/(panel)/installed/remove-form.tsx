"use client";

import { removeInstalled } from "@/app/actions";
import { ServerChips } from "@/components/fields";
import { FormDialog } from "@/components/form-dialog";
import { Trash2 } from "@/components/icons";

export default function RemoveForm({ plugin, servers }: { plugin: string; servers: { id: number; name: string }[] }) {
  return (
    <FormDialog
      trigger={<Trash2 size={14} />}
      triggerVariant="ghost"
      triggerTitle={`${plugin} entfernen`}
      title={`${plugin} entfernen`}
      description={`Laufende Server starten neu, sofern das dort eingeschaltet ist. Plugins, die ${plugin} brauchen, laden danach nicht mehr.`}
      action={removeInstalled.bind(null, plugin)}
      submitLabel="Entfernen"
      pendingLabel="Entferne..."
      danger
    >
      <div className="field">
        <span>Von welchen Servern?</span>
        <ServerChips servers={servers} checked={() => servers.length === 1} />
        <small>Die JAR wird gesichert und lässt sich unter Verlauf, Alte Versionen zurückholen.</small>
      </div>
    </FormDialog>
  );
}
