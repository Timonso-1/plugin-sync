import Link from "next/link";
import { ChevronRight, FileText, Folder } from "@/components/icons";
import { Alert, Card, Empty } from "@/components/ui";
import { listConfigs, readConfig, safePath, type ConfigEntry } from "@/lib/configs";
import { listConfigBackups, listServers, type ServerRow } from "@/lib/db";
import type { Ability } from "@/lib/permissions";
import { errorMessage, formatBytes, formatDateTime } from "@/lib/util";
import ConfigEditor from "./config-editor";

const settle = <T,>(work: Promise<T>): Promise<T | { failed: string }> => work.catch((error: unknown) => ({ failed: errorMessage(error) }));
const parentOf = (path: string) => path.split("/").slice(0, -1).join("/");

/** Links die Dateien eines Ordners, rechts die geöffnete Datei. */
export default async function ConfigsTab({
  server,
  ability,
  folder: wantedFolder,
  file: wantedFile,
}: {
  server: ServerRow;
  ability: Ability;
  folder?: string;
  file?: string;
}) {
  const file = wantedFile ? safePath(wantedFile) : "";
  const folder = file ? parentOf(file) : safePath(wantedFolder ?? "");
  if (file === null || folder === null) return <Alert tone="danger">Diesen Pfad gibt es nicht.</Alert>;

  const [entries, content, backups, servers] = await Promise.all([
    settle(listConfigs(server, folder)),
    file ? settle(readConfig(server, file)) : null,
    file ? listConfigBackups(server.id, file) : [],
    listServers(),
  ]);

  return (
    <div className="configs">
      <Card title="Dateien" subtitle="Aus dem Plugin-Ordner" flush>
        <Path serverId={server.id} folder={folder} />
        <Files serverId={server.id} entries={entries} active={file} />
      </Card>
      {file && content ? (
        "failed" in content ? (
          <Card title={file.split("/").at(-1)} subtitle={file}>
            <Alert tone="danger">{content.failed}</Alert>
          </Card>
        ) : (
          // Kein Schlüssel aus dem Inhalt: Eine Aktualisierung der Seite darf ungespeicherte Eingaben nicht verwerfen
          <ConfigEditor
            key={file}
            serverId={server.id}
            serverName={server.name}
            path={file}
            initial={content}
            canCompare={ability.filter("configs", servers).some((entry) => entry.id !== server.id)}
            backups={backups.map((backup) => ({ id: backup.id, label: `${formatDateTime(backup.created_at)}, ersetzt von ${backup.actor_name}` }))}
          />
        )
      ) : (
        <Card>
          <Empty icon={<FileText size={20} />} title="Keine Datei geöffnet">
            Wähle links einen Plugin-Ordner und darin eine Datei. Vor jeder Änderung wird die alte Fassung gesichert.
          </Empty>
        </Card>
      )}
    </div>
  );
}

const linkTo = (serverId: number, key: "folder" | "file", path: string) =>
  `/servers/${serverId}?${new URLSearchParams({ tab: "configs", ...(path && { [key]: path }) })}`;

function Path({ serverId, folder }: { serverId: number; folder: string }) {
  const parts = folder ? folder.split("/") : [];
  return (
    <nav className="config-path" aria-label="Ordner">
      <Link href={linkTo(serverId, "folder", "")} scroll={false}>
        Plugins
      </Link>
      {parts.map((part, index) => (
        <span key={index}>
          <ChevronRight size={13} className="muted" />
          <Link href={linkTo(serverId, "folder", parts.slice(0, index + 1).join("/"))} scroll={false}>
            {part}
          </Link>
        </span>
      ))}
    </nav>
  );
}

function Files({ serverId, entries, active }: { serverId: number; entries: ConfigEntry[] | { failed: string }; active: string }) {
  if ("failed" in entries) {
    return (
      <div className="card-pad">
        <Alert tone="danger">Ordner nicht lesbar: {entries.failed}</Alert>
      </div>
    );
  }
  if (!entries.length) return <Empty icon={<Folder size={20} />} title="Keine Configs in diesem Ordner" />;
  return (
    <ul className="config-files">
      {entries.map((entry) => (
        <li key={entry.path}>
          <Link
            href={linkTo(serverId, entry.isFolder ? "folder" : "file", entry.path)}
            scroll={false}
            aria-current={entry.path === active ? "page" : undefined}
          >
            {entry.isFolder ? <Folder size={15} /> : <FileText size={15} />}
            <span>{entry.name}</span>
            {!entry.isFolder && <small>{formatBytes(entry.size)}</small>}
          </Link>
        </li>
      ))}
    </ul>
  );
}
