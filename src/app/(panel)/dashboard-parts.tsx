import Link from "next/link";
import { CircleCheck } from "@/components/icons";
import { Badge, Card, Empty } from "@/components/ui";
import type { AssignmentRow, PluginRow } from "@/lib/db";
import type { Ability } from "@/lib/permissions";
import { isOutdated } from "./plugins/plugin-badges";

const MAX_ITEMS = 6;

/** Plugins, um die sich jemand kümmern sollte: erst Fehler, dann offene Updates. */
export function TodoCard({ plugins, assignments }: { plugins: PluginRow[]; assignments: AssignmentRow[] }) {
  const failing = plugins.filter((plugin) => plugin.last_error);
  const outdated = plugins.filter(
    (plugin) => !plugin.last_error && isOutdated(plugin, assignments.filter((entry) => entry.plugin_id === plugin.id)),
  );
  const items = [...failing, ...outdated];

  return (
    <Card title="Zu tun" subtitle="Fehler und offene Updates deiner Plugins" flush>
      {items.length === 0 ? (
        <Empty icon={<CircleCheck size={20} />} title="Alles in Ordnung" />
      ) : (
        <ul className="list">
          {items.slice(0, MAX_ITEMS).map((plugin) => (
            <li key={plugin.id} className="list-row">
              <div className="list-main">
                <Link href={`/plugins/${plugin.id}`} className="list-title">
                  {plugin.name ?? plugin.ref}
                </Link>
                <div className={`list-sub${plugin.last_error ? " text-danger" : ""}`}>
                  {plugin.last_error ?? (plugin.auto_update ? "Wird automatisch installiert" : "Wartet darauf, dass du es installierst")}
                </div>
              </div>
              {plugin.last_error ? <Badge tone="danger">Fehler</Badge> : <Badge tone="info">{`Update auf ${plugin.latest_version}`}</Badge>}
            </li>
          ))}
          {items.length > MAX_ITEMS && (
            <li className="list-row">
              <Link href="/plugins" className="small muted">{`${items.length - MAX_ITEMS} weitere ansehen`}</Link>
            </li>
          )}
        </ul>
      )}
    </Card>
  );
}

/** Erklärt die ersten Schritte, solange noch etwas fehlt. */
export function FirstSteps({ ability, hasServers, hasPlugins }: { ability: Ability; hasServers: boolean; hasPlugins: boolean }) {
  if (!ability.can("manageServers") || !ability.can("managePlugins") || (hasServers && hasPlugins)) return null;
  const steps = [
    { done: hasServers, href: "/servers", title: "Server übernehmen", text: "PluginSync zeigt dir alle Server, die dein Pelican-Key sieht." },
    { done: hasPlugins, href: "/plugins", title: "Plugin hinzufügen", text: "Von Modrinth, Hangar oder GitHub. Neue Versionen kommen dann von selbst." },
    { done: false, href: "/deploy", title: "Eigene JAR hochladen", text: "Für Plugins, die es dort nicht gibt. Geht auf mehrere Server gleichzeitig." },
  ];
  return (
    <Card title="So fängst du an">
      <ol className="steps">
        {steps.map((step, index) => (
          <li key={step.href}>
            <span className={`step${step.done ? " is-done" : ""}`}>{step.done ? <CircleCheck size={16} /> : index + 1}</span>
            <div>
              <Link href={step.href}>{step.title}</Link>
              <p className="muted small">{step.text}</p>
            </div>
          </li>
        ))}
      </ol>
    </Card>
  );
}
