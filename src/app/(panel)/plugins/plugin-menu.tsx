import { removePlugin, toggleAutoUpdate, updatePluginNow } from "@/app/actions";
import { ActionButton } from "@/components/action-button";
import { Power, RefreshCw, Trash2 } from "@/components/icons";
import type { AssignmentRow, PluginRow, ServerRow } from "@/lib/db";
import type { Ability } from "@/lib/permissions";
import { AssignServersDialog, EditPluginDialog } from "./plugin-dialogs";

export interface PluginItem {
  plugin: PluginRow;
  /** Alle Zuordnungen, auch zu Servern, die dieser Account nicht sieht. */
  assignments: AssignmentRow[];
  servers: ServerRow[];
  ability: Ability;
}

export const canUpdate = ({ assignments, ability }: PluginItem) =>
  assignments.length > 0 && assignments.every((entry) => ability.canOn("deploy", entry.server_id));

export function UpdateNow({ item, variant }: { item: PluginItem; variant: "secondary" | "menu" }) {
  const { plugin, assignments } = item;
  if (!canUpdate(item)) return null;
  return (
    <ActionButton
      action={updatePluginNow.bind(null, plugin.id)}
      variant={variant}
      size={variant === "menu" ? "sm" : "md"}
      confirm={{
        title: `${plugin.name ?? plugin.ref} jetzt aktualisieren?`,
        text: `Die neueste Version geht sofort an ${assignments.length === 1 ? "einen Server" : `alle ${assignments.length} Server`}, ohne Testserver zuerst und egal zu welcher Uhrzeit. Laufende Server starten neu, sofern das dort eingeschaltet ist.`,
        label: "Aktualisieren",
      }}
    >
      <RefreshCw size={14} /> Jetzt aktualisieren
    </ActionButton>
  );
}

/** Einträge für das Menü eines Plugins. Leer, wenn dieser Account nichts davon darf. */
export function pluginMenu(item: PluginItem) {
  const { plugin, assignments, servers, ability } = item;
  const name = plugin.name ?? plugin.ref;
  const manage = ability.can("managePlugins");
  const deployable = ability.filter("deploy", servers);
  // Die Quelle ändern heißt anderen Code verteilen, das braucht das Recht auf allen betroffenen Servern
  const manageSource = manage && assignments.every((entry) => ability.canOn("deploy", entry.server_id));
  if (!manage && !canUpdate(item)) return null;

  return (
    <>
      <UpdateNow item={item} variant="menu" />
      {manageSource && (
        <>
          <ActionButton action={toggleAutoUpdate.bind(null, plugin.id, !plugin.auto_update)} variant="menu">
            <Power size={14} /> Auto-Update {plugin.auto_update ? "ausschalten" : "einschalten"}
          </ActionButton>
          <EditPluginDialog plugin={plugin} />
        </>
      )}
      {manage && deployable.length > 0 && (
        <AssignServersDialog
          plugin={plugin}
          servers={deployable.map(({ id, name: label }) => ({ id, name: label }))}
          assigned={assignments.map((entry) => entry.server_id)}
        />
      )}
      {manage && (
        <ActionButton
          action={removePlugin.bind(null, plugin.id)}
          variant="menu"
          danger
          confirm={{
            title: `${name} aus PluginSync entfernen?`,
            text: "Es wird nicht mehr aktualisiert. Auf den Servern bleibt das Plugin installiert.",
            label: "Entfernen",
            danger: true,
          }}
        >
          <Trash2 size={14} /> Entfernen
        </ActionButton>
      )}
    </>
  );
}
