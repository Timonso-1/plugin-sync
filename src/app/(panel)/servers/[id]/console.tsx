"use client";

import { memo, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { sendConsoleCommand } from "@/app/server-actions";
import { ChevronDown, LoaderCircle, Search } from "@/components/icons";
import { Alert, Badge, Card } from "@/components/ui";
import { parseAnsi } from "@/lib/ansi";
import type { ConsoleEvent } from "@/lib/console";
import { describeState } from "../state";

const MAX_LINES = 1_000;
const MAX_HISTORY = 50;

interface Line {
  id: number;
  text: string;
  /** Selbst eingegebener Befehl. */
  own?: boolean;
}

/** Konsole eines Servers: Ausgabe live, Befehle über eine Server Action. */
export default function Console({ serverId }: { serverId: number }) {
  const [lines, setLines] = useState<Line[]>([]);
  const [state, setState] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState("");
  const [atEnd, setAtEnd] = useState(true);
  const output = useRef<HTMLDivElement>(null);
  const nextId = useRef(0);

  const append = (added: Omit<Line, "id">[]) =>
    setLines((current) => [...current, ...added.map((line) => ({ ...line, id: nextId.current++ }))].slice(-MAX_LINES));

  useEffect(() => {
    const source = new EventSource(`/api/servers/${serverId}/console`);
    source.onopen = () => {
      // Nach jedem Verbinden schickt Wings die letzten Zeilen noch einmal
      setLines([]);
      setConnected(true);
      setError(null);
    };
    source.onmessage = ({ data }) => {
      const events = JSON.parse(data as string) as ConsoleEvent[];
      const texts = events.flatMap((event) => (event.type === "line" ? event.text.split(/\r?\n/) : []));
      if (texts.length) append(texts.map((text) => ({ text })));
      for (const event of events) {
        if (event.type === "state") setState(event.state);
        if (event.type === "error") {
          setError(event.message);
          setConnected(false);
          // Sonst versucht es der Browser alle paar Sekunden mit demselben Ergebnis
          source.close();
        }
      }
    };
    source.onerror = () => {
      setConnected(false);
      if (source.readyState === EventSource.CLOSED) setError((current) => current ?? "Die Verbindung wurde beendet.");
    };
    return () => source.close();
  }, [serverId, attempt]);

  useEffect(() => {
    if (atEnd && output.current) output.current.scrollTop = output.current.scrollHeight;
  }, [lines, atEnd, filter]);

  const reconnect = () => {
    setError(null);
    setAttempt((value) => value + 1);
  };

  const needle = filter.trim().toLowerCase();
  const shown = needle ? lines.filter((line) => line.text.toLowerCase().includes(needle)) : lines;
  const status = connected && state ? describeState({ state }) : null;

  return (
    <Card
      title="Konsole"
      subtitle="Ausgabe des Servers live. Jeder Befehl steht im Verlauf unter „Wer hat was getan“."
      action={status ? <Badge tone={status.tone}>{status.label}</Badge> : !error && <LoaderCircle size={16} className="spin muted" />}
    >
      {error && (
        <Alert tone="danger">
          {error}{" "}
          <button type="button" className="link" onClick={reconnect}>
            Neu verbinden
          </button>
        </Alert>
      )}
      <label className="search">
        <Search size={15} />
        <input type="search" value={filter} placeholder="Ausgabe filtern" aria-label="Ausgabe filtern" onChange={(event) => setFilter(event.target.value)} />
      </label>
      <div className="console-wrap">
        <div
          ref={output}
          className="console"
          role="log"
          aria-label="Ausgabe"
          tabIndex={0}
          onScroll={({ currentTarget: { scrollTop, scrollHeight, clientHeight } }) => setAtEnd(scrollHeight - scrollTop - clientHeight < 24)}
        >
          {shown.map((line) => (
            <ConsoleLine key={line.id} text={line.text} own={line.own} />
          ))}
          {shown.length === 0 && (
            <p className="faint">{needle ? "Keine Zeile passt dazu." : state === "offline" ? "Der Server ist ausgeschaltet." : "Noch keine Ausgabe."}</p>
          )}
        </div>
        {!atEnd && (
          <button type="button" className="btn btn-secondary btn-sm console-end" onClick={() => setAtEnd(true)}>
            <ChevronDown size={14} /> Zum Ende
          </button>
        )}
      </div>
      <CommandInput
        serverId={serverId}
        disabled={!connected || state === "offline"}
        onSent={(command) => {
          append([{ text: `> ${command}`, own: true }]);
          setAtEnd(true);
        }}
      />
    </Card>
  );
}

const ConsoleLine = memo(function ConsoleLine({ text, own }: { text: string; own?: boolean }) {
  return (
    <div className={own ? "is-own" : undefined}>
      {parseAnsi(text).map((span, index) => (
        <span key={index} style={{ color: span.color, fontWeight: span.bold ? 600 : undefined }}>
          {span.text}
        </span>
      ))}
    </div>
  );
});

function CommandInput({ serverId, disabled, onSent }: { serverId: number; disabled: boolean; onSent: (command: string) => void }) {
  const [command, setCommand] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  /** Stelle im Verlauf, von hinten gezählt. 0 ist die eigene Eingabe. */
  const [position, setPosition] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const sent = command.trim();
    if (!sent || pending) return;
    setPending(true);
    setError(null);
    const result = await sendConsoleCommand(serverId, sent).catch(() => ({ error: "Das Panel ist nicht erreichbar." }));
    setPending(false);
    if (result.error) return setError(result.error);
    onSent(sent);
    setHistory((current) => [...current.filter((entry) => entry !== sent), sent].slice(-MAX_HISTORY));
    setPosition(0);
    setCommand("");
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.key === "ArrowUp" ? 1 : event.key === "ArrowDown" ? -1 : 0;
    const next = position + step;
    if (!step || next < 0 || next > history.length) return;
    event.preventDefault();
    setPosition(next);
    setCommand(next === 0 ? "" : history[history.length - next]);
  };

  return (
    <form className="command" onSubmit={submit}>
      <input
        value={command}
        className="mono"
        placeholder={disabled ? "Der Server läuft nicht" : "Befehl, zum Beispiel: list"}
        aria-label="Befehl"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        maxLength={500}
        disabled={disabled}
        onChange={(event) => setCommand(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <button type="submit" className="btn btn-primary" disabled={disabled || pending || !command.trim()}>
        {pending && <LoaderCircle size={14} className="spin" />} Senden
      </button>
      {error && <p className="text-danger small">{error}</p>}
    </form>
  );
}
