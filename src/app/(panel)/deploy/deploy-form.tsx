"use client";

import { Check, FileArchive, LoaderCircle, Power, RotateCw, Upload, X } from "@/components/icons";
import { useRouter } from "next/navigation";
import { useRef, useState, type DragEvent, type FormEvent } from "react";
import type { DeployState } from "@/app/actions";
import { useToast } from "@/components/toast";
import { Alert, Badge, Card, StatusBadge } from "@/components/ui";
import { MAX_UPLOAD_BYTES } from "@/lib/limits";
import { formatBytes } from "@/lib/util";
import { upload } from "./upload";

export default function DeployForm({ servers, only }: { servers: { id: number; name: string }[]; only?: number }) {
  const router = useRouter();
  const toast = useToast();
  const [state, setState] = useState<DeployState>(null);
  /** Hochgeladener Anteil von 0 bis 1, null solange nichts läuft. */
  const [progress, setProgress] = useState<number | null>(null);
  const pending = progress !== null;
  const [files, setFiles] = useState<File[]>([]);
  const [selected, setSelected] = useState<Set<number>>(
    new Set(only ? [only] : servers.map((server) => server.id)),
  );
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const addFiles = (incoming: FileList | null) => {
    if (!incoming) return;
    const jars = [...incoming].filter((file) => file.name.toLowerCase().endsWith(".jar"));
    if (jars.length < incoming.length) toast("danger", "Nur JAR-Dateien werden übernommen.");
    if (jars.length) setState(null);
    setFiles((current) => {
      const byName = new Map(current.map((file) => [file.name, file]));
      for (const file of jars) byName.set(file.name, file);
      return [...byName.values()];
    });
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    addFiles(event.dataTransfer.files);
  };

  const toggleServer = (id: number) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  const tooLarge = totalBytes > MAX_UPLOAD_BYTES;
  const canSubmit = files.length > 0 && selected.size > 0 && !pending && !tooLarge;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSubmit) return;
    const form = new FormData(event.currentTarget);
    for (const file of files) form.append("jars", file);
    for (const id of selected) form.append("servers", String(id));
    setState(null);
    setProgress(0);
    const result = await upload(form, setProgress);
    setProgress(null);
    setState(result);
    if (!result.results) return;
    const failed = result.results.some((entry) => entry.error || entry.outcomes.some(({ status }) => status === "error"));
    if (failed) toast("danger", "Nicht alles hat geklappt, Details stehen im Ergebnis.");
    else {
      toast("success", "Deploy abgeschlossen.");
      setFiles([]);
    }
    router.refresh();
  };

  return (
    <form onSubmit={submit} className="grid-main">
      <div className="stack">
        <Card title="Plugin-JARs" subtitle="Mehrere Dateien gleichzeitig möglich">
          <div
            className={`dropzone${dragging ? " is-dragging" : ""}`}
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            onClick={() => inputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") inputRef.current?.click();
            }}
          >
            <Upload size={22} />
            <strong>JARs hierher ziehen</strong>
            <span className="muted">oder klicken, um Dateien auszuwählen</span>
            <input
              ref={inputRef}
              type="file"
              accept=".jar"
              multiple
              hidden
              onChange={(event) => {
                addFiles(event.target.files);
                event.target.value = "";
              }}
            />
          </div>

          {files.length > 0 && (
            <ul className="file-list">
              {files.map((file) => (
                <li key={file.name}>
                  <FileArchive size={16} className="muted" />
                  <span className="file-name">{file.name}</span>
                  <span className="muted">{formatBytes(file.size)}</span>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`${file.name} entfernen`}
                    onClick={() => setFiles((current) => current.filter((entry) => entry !== file))}
                  >
                    <X size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {state?.error && <Alert tone="danger">{state.error}</Alert>}

        {state?.results && (
          <Card title="Ergebnis" subtitle="Pro Server und Plugin" flush>
            <ul className="list">
              {state.results.map((result) => (
                <li key={result.serverId} className="result-block">
                  <div className="result-head">
                    <strong>{result.server}</strong>
                    {result.restarted ? (
                      <Badge tone="info">
                        <RotateCw size={11} /> Neustart ausgelöst
                      </Badge>
                    ) : (
                      <Badge>Kein Neustart</Badge>
                    )}
                  </div>
                  {result.error && <p className="text-danger small">{result.error}</p>}
                  {result.checking && (
                    <p className="muted small">
                      Startprüfung läuft. Lädt ein Plugin nicht, kommt die alte Version automatisch zurück.
                    </p>
                  )}
                  {result.notice && <p className="muted small">{result.notice}</p>}
                  {result.outcomes.map((outcome) => (
                    <div key={outcome.plugin} className="result-row">
                      <span>{outcome.plugin}</span>
                      <span className="result-msg muted">{outcome.message}</span>
                      <StatusBadge status={outcome.status} />
                    </div>
                  ))}
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>

      <div className="stack">
        <Card
          title="Zielserver"
          action={
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() =>
                setSelected(selected.size === servers.length ? new Set() : new Set(servers.map((server) => server.id)))
              }
            >
              {selected.size === servers.length ? "Keine" : "Alle"}
            </button>
          }
        >
          <div className="option-list">
            {servers.map((server) => {
              const isOn = selected.has(server.id);
              return (
                <button
                  key={server.id}
                  type="button"
                  className={`option${isOn ? " is-on" : ""}`}
                  onClick={() => toggleServer(server.id)}
                  aria-pressed={isOn}
                >
                  <span className="checkbox">{isOn && <Check size={12} />}</span>
                  {server.name}
                </button>
              );
            })}
          </div>

          <label className="switch-row">
            <input type="checkbox" name="restart" defaultChecked className="switch" />
            <span>
              <Power size={14} /> Server danach neu starten
            </span>
          </label>

          <button type="submit" className="btn btn-primary btn-block" disabled={!canSubmit}>
            {pending ? <LoaderCircle size={15} className="spin" /> : <Upload size={15} />}
            {pending
              ? progress < 1
                ? `Lade hoch, ${Math.floor(progress * 100)} %`
                : "Verteile auf die Server..."
              : `${files.length} Plugin${files.length === 1 ? "" : "s"} auf ${selected.size} Server deployen`}
          </button>
          {pending && <progress className="progress" value={progress} aria-label="Upload" />}
          {tooLarge && (
            <Alert tone="danger">
              Zusammen {formatBytes(totalBytes)}, erlaubt sind {formatBytes(MAX_UPLOAD_BYTES)} pro Deploy.
            </Alert>
          )}
        </Card>
      </div>
    </form>
  );
}
