"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type SyntheticEvent } from "react";
import { compareConfig, loadConfigBackup, saveConfigFile, type ConfigOnServer } from "@/app/server-actions";
import { Dialog } from "@/components/dialog";
import { DiffView } from "@/components/diff-view";
import { History, LoaderCircle, Server } from "@/components/icons";
import { useToast } from "@/components/toast";
import { Alert, Badge, Card } from "@/components/ui";
import { UnsavedGuard } from "@/components/unsaved";
import { ConfigSource } from "./config-source";

interface Props {
  serverId: number;
  serverName: string;
  path: string;
  initial: { content: string; hash: string };
  /** Es gibt weitere Server, deren Configs dieser Account sehen darf. */
  canCompare: boolean;
  backups: { id: number; label: string }[];
}

type Open = "save" | "compare" | "backups" | null;

/** Eine Config bearbeiten. Gespeichert wird erst, nachdem die Änderungen noch einmal zu sehen waren. */
export default function ConfigEditor({ serverId, serverName, path, initial, canCompare, backups }: Props) {
  const router = useRouter();
  const toast = useToast();
  const [saved, setSaved] = useState(initial);
  const [content, setContent] = useState(initial.content);
  const [line, setLine] = useState(1);
  const [open, setOpen] = useState<Open>(null);
  const [invalid, setInvalid] = useState<string | null>(null);
  const [error, setError] = useState<{ message: string; conflict: boolean } | null>(null);
  const [pending, startTransition] = useTransition();
  const dirty = content !== saved.content;

  const close = () => {
    setOpen(null);
    setInvalid(null);
    setError(null);
  };

  const save = () =>
    startTransition(async () => {
      setError(null);
      const form = new FormData();
      form.set("content", new Blob([content]));
      const result = await saveConfigFile(serverId, path, form, saved.hash, invalid !== null).catch(() => ({
        error: "Das Panel ist nicht erreichbar. Ob gespeichert wurde, siehst du nach dem Neuladen.",
      }));
      if ("invalid" in result) return setInvalid(result.invalid);
      if ("error" in result) return setError({ message: result.error, conflict: "conflict" in result && Boolean(result.conflict) });
      setSaved(result);
      setContent(result.content);
      close();
      toast("success", "Gespeichert. Das Plugin liest es erst nach einem Neustart oder eigenem Reload.");
      router.refresh();
    });

  const takeOver = (text: string) => {
    setContent(text);
    close();
    toast("success", "In den Editor übernommen, aber noch nicht gespeichert.");
  };

  const trackLine = ({ currentTarget }: SyntheticEvent<HTMLTextAreaElement>) =>
    setLine(currentTarget.value.slice(0, currentTarget.selectionStart).split("\n").length);

  return (
    <Card title={path.split("/").at(-1)} subtitle={path} action={dirty && <Badge tone="warning">Nicht gespeichert</Badge>}>
      <UnsavedGuard active={dirty} />
      <textarea
        className="mono config-text"
        value={content}
        aria-label={`Inhalt von ${path}`}
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        wrap="off"
        onChange={(event) => {
          setContent(event.target.value);
          trackLine(event);
        }}
        onSelect={trackLine}
      />
      <div className="config-actions">
        <button type="button" className="btn btn-primary" disabled={!dirty} onClick={() => setOpen("save")}>
          Speichern
        </button>
        <button type="button" className="btn btn-ghost" disabled={!dirty} onClick={() => setContent(saved.content)}>
          Zurücknehmen
        </button>
        <span className="muted small config-line">Zeile {line}</span>
        {canCompare && (
          <button type="button" className="btn btn-secondary" onClick={() => setOpen("compare")}>
            <Server size={14} /> Mit Servern vergleichen
          </button>
        )}
        <button type="button" className="btn btn-secondary" disabled={!backups.length} onClick={() => setOpen("backups")}>
          <History size={14} /> {backups.length ? "Alte Fassungen" : "Noch keine alten Fassungen"}
        </button>
      </div>

      {open === "save" && (
        <Dialog title={`${path.split("/").at(-1)} speichern?`} description={`Auf ${serverName}. Die alte Fassung wird vorher gesichert.`} size="lg" locked={pending} onClose={close}>
          <div className="dialog-body form">
            <DiffView before={saved.content} after={content} />
            {invalid && (
              <Alert tone="danger">
                <strong>Hier stimmt etwas nicht:</strong> {invalid}. So kann das Plugin die Datei vermutlich nicht lesen.
              </Alert>
            )}
            {error && <Alert tone="danger">{error.message}</Alert>}
          </div>
          <footer className="dialog-footer">
            <button type="button" className="btn btn-secondary" disabled={pending} onClick={close}>
              Weiter bearbeiten
            </button>
            {!error?.conflict && (
              <button type="button" className={`btn btn-${invalid ? "danger" : "primary"}`} disabled={pending} onClick={save}>
                {pending && <LoaderCircle size={14} className="spin" />} {invalid ? "Trotzdem speichern" : "Speichern"}
              </button>
            )}
          </footer>
        </Dialog>
      )}

      {open === "compare" && (
        <ConfigSource<ConfigOnServer>
          title="Mit anderen Servern vergleichen"
          description={`Rot steht nur auf ${serverName}, Grün nur auf dem anderen Server.`}
          current={content}
          load={() => compareConfig(serverId, path)}
          describe={(entry) => ({
            id: entry.id,
            label: entry.name,
            content: entry.content,
            note: entry.error ?? (entry.content === content ? "Gleich" : "Anders"),
          })}
          onTakeOver={takeOver}
          onClose={close}
        />
      )}

      {open === "backups" && (
        <ConfigSource<Props["backups"][number]>
          title="Alte Fassungen"
          description="Rot steht nur in der jetzigen Fassung, Grün nur in der alten."
          current={content}
          load={async () => backups}
          describe={(backup) => ({ id: backup.id, label: backup.label, open: () => loadConfigBackup(backup.id) })}
          onTakeOver={takeOver}
          onClose={close}
        />
      )}
    </Card>
  );
}
