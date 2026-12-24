import { ChevronRight, LoaderCircle, TriangleAlert } from "@/components/icons";
import { Alert, Badge, Card, Empty } from "@/components/ui";
import type { PreviewItem, ServerPreview } from "@/lib/precheck";

/** Was der Upload auf den gewählten Servern ändert, bevor etwas hochgeladen ist. */
export function PreviewCard({
  servers,
  previews,
  checking,
  error,
}: {
  servers: { id: number; name: string }[];
  previews: ServerPreview[];
  checking: boolean;
  error: string | null;
}) {
  return (
    <Card
      icon={<span className="step">3</span>}
      title="Was sich ändert"
      subtitle="Geprüft werden Abhängigkeiten und Minecraft-Version"
      action={checking && previews.length > 0 && <LoaderCircle size={16} className="spin muted" />}
      flush
    >
      {error && (
        <div className="card-pad">
          <Alert tone="danger">{error} Hochladen geht trotzdem.</Alert>
        </div>
      )}
      {previews.length === 0 && checking && <Empty icon={<LoaderCircle size={20} className="spin" />} title="Prüfe die Server" />}
      <ul className="list">
        {servers.map((server) => {
          const preview = previews.find((entry) => entry.serverId === server.id);
          if (!preview) return null;
          return (
            <li key={server.id} className="result-block">
              <div className="result-head">
                <strong>{server.name}</strong>
                <span className="muted small">{preview.software ?? "Version unbekannt, nur Abhängigkeiten geprüft"}</span>
              </div>
              {preview.error && <p className="text-danger small">{preview.error}</p>}
              {preview.items.map((item) => (
                <Item key={item.plugin} item={item} />
              ))}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function Item({ item }: { item: PreviewItem }) {
  return (
    <div className="preview-row">
      <span>{item.plugin}</span>
      <span className="version-change mono">
        {item.from.length > 0 && !item.same && (
          <>
            <span className="muted">{item.from.join(", ")}</span>
            <ChevronRight size={13} className="muted" />
          </>
        )}
        {item.to ?? "ohne Version"}
      </span>
      {item.same ? <Badge>Schon installiert</Badge> : item.from.length ? <Badge tone="info">Wird ersetzt</Badge> : <Badge tone="success">Neu</Badge>}
      {item.warnings.map((warning) => (
        <p key={warning} className="preview-warning text-warning small">
          <TriangleAlert size={14} /> {warning}
        </p>
      ))}
    </div>
  );
}
