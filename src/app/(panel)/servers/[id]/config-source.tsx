"use client";

import { useEffect, useRef, useState } from "react";
import { Dialog } from "@/components/dialog";
import { DiffView } from "@/components/diff-view";
import { ChevronRight, LoaderCircle } from "@/components/icons";
import { Alert, Empty } from "@/components/ui";

interface Item {
  id: number;
  label: string;
  note?: string;
  content?: string;
  /** Holt den Inhalt erst beim Öffnen. */
  open?: () => Promise<{ error: string } | { content: string }>;
}

const OFFLINE = { error: "Das Panel ist nicht erreichbar." };

/** Andere Fassungen derselben Datei: auswählen, Unterschiede ansehen, in den Editor übernehmen. */
export function ConfigSource<T>({
  title,
  description,
  current,
  load,
  describe,
  onTakeOver,
  onClose,
}: {
  title: string;
  description: string;
  current: string;
  load: () => Promise<{ error: string } | T[]>;
  describe: (entry: T) => Item;
  onTakeOver: (content: string) => void;
  onClose: () => void;
}) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<{ label: string; content: string } | null>(null);
  const [loading, setLoading] = useState<number | null>(null);
  // Die Funktionen entstehen bei jedem Rendern neu, geladen wird aber nur einmal
  const start = useRef({ load, describe });

  useEffect(() => {
    let active = true;
    void start.current.load().catch(() => OFFLINE).then((result) => {
      if (!active) return;
      if ("error" in result) setError(result.error);
      else setItems(result.map(start.current.describe));
    });
    return () => {
      active = false;
    };
  }, []);

  const choose = async (item: Item) => {
    if (item.content !== undefined) return setChosen({ label: item.label, content: item.content });
    if (!item.open) return;
    setLoading(item.id);
    setError(null);
    const result = await item.open().catch(() => OFFLINE);
    setLoading(null);
    if ("error" in result) setError(result.error);
    else setChosen({ label: item.label, content: result.content });
  };

  return (
    <Dialog title={title} description={chosen ? description : undefined} size="lg" onClose={onClose}>
      <div className="dialog-body form">
        {error && <Alert tone="danger">{error}</Alert>}
        {chosen ? (
          <>
            <strong>{chosen.label}</strong>
            <DiffView before={current} after={chosen.content} />
          </>
        ) : items ? (
          <ul className="item-list source-list">
            {items.map((item) => (
              <li key={item.id}>
                <button type="button" disabled={(item.content === undefined && !item.open) || loading !== null} onClick={() => choose(item)}>
                  <span>{item.label}</span>
                  {item.note && <span className="muted small">{item.note}</span>}
                  {loading === item.id ? <LoaderCircle size={14} className="spin muted" /> : <ChevronRight size={14} className="muted" />}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          !error && <Empty icon={<LoaderCircle size={20} className="spin" />} title="Lese die Dateien" />
        )}
      </div>
      <footer className="dialog-footer">
        <button type="button" className="btn btn-secondary" onClick={chosen ? () => setChosen(null) : onClose}>
          {chosen ? "Zurück" : "Schließen"}
        </button>
        {chosen && chosen.content !== current && (
          <button type="button" className="btn btn-primary" onClick={() => onTakeOver(chosen.content)}>
            In den Editor übernehmen
          </button>
        )}
      </footer>
    </Dialog>
  );
}
