"use client";

import { useMemo } from "react";
import { diffLines } from "@/lib/diff";

const SIGNS = { added: "+", removed: "-", same: " ", gap: "" };

/** Unterschiede zweier Fassungen, Zeile für Zeile. */
export function DiffView({ before, after }: { before: string; after: string }) {
  const lines = useMemo(() => diffLines(before, after), [before, after]);
  if (!lines.length) return <p className="muted">Kein Unterschied.</p>;
  return (
    <div className="diff mono" role="group" aria-label="Unterschiede" tabIndex={0}>
      {lines.map((line, index) =>
        line.type === "gap" ? (
          <div key={index} className="diff-gap">
            ...
          </div>
        ) : (
          <div key={index} className={`diff-line is-${line.type}`}>
            <span className="diff-number">{line.line}</span>
            <span className="diff-sign">{SIGNS[line.type]}</span>
            <span>{line.text || " "}</span>
          </div>
        ),
      )}
    </div>
  );
}
