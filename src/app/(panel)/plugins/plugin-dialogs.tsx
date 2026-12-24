"use client";

import { addPlugin, editPlugin, savePluginServers } from "@/app/actions";
import { ServerChips, Toggle } from "@/components/fields";
import { FormDialog } from "@/components/form-dialog";
import { Pencil, Plus, Server } from "@/components/icons";
import type { PluginRow } from "@/lib/db";
import PluginFields from "./plugin-fields";

type ServerOption = { id: number; name: string };

export function AddPluginDialog({ servers }: { servers: ServerOption[] }) {
  return (
    <FormDialog
      trigger={
        <>
          <Plus size={15} /> Plugin hinzufügen
        </>
      }
      triggerVariant="primary"
      triggerSize="md"
      title="Plugin hinzufügen"
      description="PluginSync sucht dort regelmäßig nach neuen Versionen."
      action={addPlugin}
      submitLabel="Hinzufügen"
    >
      <PluginFields />
      {servers.length > 0 && (
        <div className="field">
          <span>Auf welche Server?</span>
          <ServerChips servers={servers} checked={() => servers.length === 1} />
          <small>Ohne Auswahl prüft PluginSync nur auf neue Versionen.</small>
        </div>
      )}
      <Toggle name="auto_update" checked>
        Neue Versionen automatisch installieren
      </Toggle>
    </FormDialog>
  );
}

export function EditPluginDialog({ plugin }: { plugin: PluginRow }) {
  return (
    <FormDialog
      trigger={
        <>
          <Pencil size={14} /> Bearbeiten
        </>
      }
      triggerVariant="menu"
      title={`Quelle von ${plugin.name ?? plugin.ref}`}
      action={editPlugin.bind(null, plugin.id)}
    >
      <PluginFields values={plugin} />
    </FormDialog>
  );
}

export function AssignServersDialog({
  plugin,
  servers,
  assigned,
}: {
  plugin: PluginRow;
  servers: ServerOption[];
  assigned: number[];
}) {
  return (
    <FormDialog
      trigger={
        <>
          <Server size={14} /> Server zuweisen
        </>
      }
      triggerVariant="menu"
      title={`Server für ${plugin.name ?? plugin.ref}`}
      description="Updates gehen nur an diese Server. Abwählen entfernt das Plugin dort nicht."
      action={savePluginServers.bind(null, plugin.id)}
    >
      <ServerChips servers={servers} checked={(id) => assigned.includes(id)} />
    </FormDialog>
  );
}
