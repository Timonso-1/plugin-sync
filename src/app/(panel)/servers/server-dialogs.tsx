"use client";

import { addServer, editServer } from "@/app/actions";
import { Field, Toggle } from "@/components/fields";
import { FormDialog } from "@/components/form-dialog";
import { Pencil, Plus } from "@/components/icons";
import type { ServerRow } from "@/lib/db";

export function AddServerDialog() {
  return (
    <FormDialog
      trigger={
        <>
          <Plus size={15} /> Manuell hinzufügen
        </>
      }
      triggerSize="md"
      title="Server hinzufügen"
      description="Nur nötig, wenn dein API-Key den Server nicht auflistet."
      action={addServer}
      submitLabel="Hinzufügen"
    >
      <Field label="Name" name="name" required placeholder="Testserver 1" />
      <Field
        label="Pelican-ID"
        name="pelican_id"
        required
        placeholder="1a2b3c4d"
        className="mono"
        hint="Kurze ID aus der Server-URL im Panel"
      />
      <Field label="Plugin-Ordner" name="plugin_dir" defaultValue="/plugins" className="mono" />
    </FormDialog>
  );
}

export function EditServerDialog({ server, variant = "menu" }: { server: ServerRow; variant?: "menu" | "secondary" }) {
  return (
    <FormDialog
      trigger={
        <>
          <Pencil size={14} /> Bearbeiten
        </>
      }
      triggerVariant={variant}
      title={`${server.name} bearbeiten`}
      size="lg"
      action={editServer.bind(null, server.id)}
    >
      <div className="field-pair">
        <Field label="Name" name="name" required defaultValue={server.name} />
        <Field label="Plugin-Ordner" name="plugin_dir" defaultValue={server.plugin_dir} className="mono" />
      </div>

      <h3>Neustart</h3>
      <Toggle name="auto_restart" checked={server.auto_restart}>
        Nach Auto-Update und Rollback neu starten
      </Toggle>
      <Toggle name="start_check" checked={server.start_check}>
        Start prüfen und bei Fehlern automatisch zurücksetzen
      </Toggle>

      <h3>Automatische Updates</h3>
      <Toggle name="canary" checked={server.canary}>
        Das ist der Testserver: Updates kommen hier zuerst an, danach auf den anderen
      </Toggle>
      <Toggle name="only_empty" checked={server.only_empty}>
        Nur aktualisieren, wenn niemand online ist
      </Toggle>
      <div className="field-pair">
        <Field label="Nur aktualisieren ab" name="window_start" type="time" defaultValue={server.window_start ?? ""} hint="Beides leer heißt jederzeit" />
        <Field label="bis" name="window_end" type="time" defaultValue={server.window_end ?? ""} />
      </div>
      <Field
        label="Adresse für die Spielerabfrage"
        name="ping_address"
        placeholder="10.0.0.5:25565"
        defaultValue={server.ping_address ?? ""}
        className="mono"
        hint="Optional, sonst wird die Adresse aus Pelican genommen"
      />
    </FormDialog>
  );
}
