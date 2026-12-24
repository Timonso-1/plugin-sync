import { Plus } from "@/components/icons";
import { adoptDetected } from "@/app/actions";
import { ActionButton } from "@/components/action-button";
import { Badge, Card } from "@/components/ui";

interface Item {
  key: string;
  title: string;
  slug: string;
  loader: string;
  servers: string[];
}

export default function Suggestions({ items }: { items: Item[] }) {
  return (
    <Card
      title="Diese Plugins kann PluginSync aktuell halten"
      subtitle="Auf Modrinth gefunden. Nach dem Übernehmen wird nur geprüft, installiert wird erst, wenn du es einschaltest."
      action={
        items.length > 1 && (
          <ActionButton
            action={adoptDetected.bind(
              null,
              items.map((item) => item.key),
            )}
            variant="secondary"
            pendingLabel="Übernehme..."
          >
            Alle übernehmen
          </ActionButton>
        )
      }
      flush
    >
      <ul className="list">
        {items.map((item) => (
          <li key={item.key} className="list-row">
            <div className="list-main">
              <div className="list-title">
                {item.title} <Badge>{item.loader}</Badge>
              </div>
              <div className="list-sub">
                <span className="mono">{item.slug}</span> · {item.servers.join(", ")}
              </div>
            </div>
            <ActionButton action={adoptDetected.bind(null, [item.key])} variant="secondary" pendingLabel="Übernehme...">
              <Plus size={13} /> Übernehmen
            </ActionButton>
          </li>
        ))}
      </ul>
    </Card>
  );
}
