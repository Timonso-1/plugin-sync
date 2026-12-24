import Link from "next/link";
import { ChevronRight } from "@/components/icons";
import type { PluginRow } from "@/lib/db";
import { formatRelative } from "@/lib/util";
import type { PluginItem } from "./plugin-menu";

/** Lange Changelogs würden die Liste aller Plugins aufblähen, die ganze Fassung steht auf der Plugin-Seite. */
const MAX_CHANGELOG = 2_000;

/** Inhalt des Dialogs vor einem Update: alte und neue Version je Server und was sich ändert. */
export function UpdatePreview({ plugin, assignments, servers }: Pick<PluginItem, "plugin" | "assignments" | "servers">) {
  const names = new Map(servers.map((server) => [server.id, server.name]));
  const latest = plugin.latest_version;
  return (
    <>
      <ul className="item-list">
        {assignments.map((entry) => (
          <li key={entry.server_id}>
            <span>{names.get(entry.server_id)}</span>
            {latest !== null && entry.installed_version === latest ? (
              <span className="muted">Schon auf {latest}</span>
            ) : (
              <span className="version-change mono">
                <span className="muted">{entry.installed_version ?? "neu"}</span>
                <ChevronRight size={13} className="muted" />
                {latest ?? "neueste Version"}
              </span>
            )}
          </li>
        ))}
      </ul>
      <Changelog plugin={plugin} />
      <p>
        Das Update geht sofort raus, ohne Testserver zuerst und egal zu welcher Uhrzeit. Laufende Server starten neu, sofern das
        dort eingeschaltet ist.
      </p>
      <p className="small">
        Zuletzt geprüft {formatRelative(plugin.last_checked)}, vor dem Installieren wird noch einmal nach einer neueren Version
        gesehen.
      </p>
    </>
  );
}

function Changelog({ plugin }: { plugin: PluginRow }) {
  const text = plugin.latest_changelog?.trim();
  if (!text) return null;
  return (
    <div className="update-changelog">
      <strong>Was ist neu in {plugin.latest_version}</strong>
      <pre className="changelog">{text.length > MAX_CHANGELOG ? `${text.slice(0, MAX_CHANGELOG)}...` : text}</pre>
      {text.length > MAX_CHANGELOG && <Link href={`/plugins/${plugin.id}`}>Alles lesen</Link>}
    </div>
  );
}
