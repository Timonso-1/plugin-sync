import { removeServer, restartServer } from "@/app/actions";
import { ActionButton } from "@/components/action-button";
import { RotateCw, Trash2 } from "@/components/icons";
import type { ServerRow } from "@/lib/db";
import type { Ability } from "@/lib/permissions";
import { EditServerDialog } from "./server-dialogs";

export function RestartServer({ server, ability, variant }: { server: ServerRow; ability: Ability; variant: "secondary" | "menu" }) {
  if (!ability.canOn("restart", server.id)) return null;
  return (
    <ActionButton
      action={restartServer.bind(null, server.id)}
      variant={variant}
      size={variant === "menu" ? "sm" : "md"}
      confirm={{
        title: `${server.name} neu starten?`,
        text: "Wer gerade online ist, fliegt vom Server.",
        label: "Neu starten",
      }}
    >
      <RotateCw size={14} /> Neu starten
    </ActionButton>
  );
}

/** Einträge für das Menü eines Servers. Leer, wenn dieser Account nichts davon darf. */
export function serverMenu(server: ServerRow, ability: Ability) {
  const [restart, edit, manage] = [
    ability.canOn("restart", server.id),
    ability.canOn("edit", server.id),
    ability.can("manageServers"),
  ];
  if (!restart && !edit && !manage) return null;
  return (
    <>
      <RestartServer server={server} ability={ability} variant="menu" />
      {edit && <EditServerDialog server={server} />}
      {manage && (
        <ActionButton
          action={removeServer.bind(null, server.id)}
          variant="menu"
          danger
          confirm={{
            title: `${server.name} aus PluginSync entfernen?`,
            text: "Auf dem Server selbst wird nichts gelöscht. Gesicherte alte Versionen bleiben dort liegen, lassen sich hier aber nicht mehr zurückspielen. Rechte, die nur für diesen Server gelten, verschwinden.",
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
