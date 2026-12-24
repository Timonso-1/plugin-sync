"use client";

import { useState } from "react";
import type { StartCheckState } from "@/app/api/servers/[id]/start-check/route";
import { RotateCw } from "@/components/icons";
import { Badge, StatusBadge } from "@/components/ui";
import type { ServerResult } from "@/lib/deploy";
import { StartCheck } from "./start-check";

/** Ergebnis eines Servers. Setzt die Startprüfung ein Plugin zurück, steht das danach auch an seiner Zeile. */
export function ServerResultBlock({ result }: { result: ServerResult }) {
  const [reverted, setReverted] = useState<StartCheckState["reverted"]>([]);
  return (
    <li className="result-block">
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
      {result.checkJob && <StartCheck serverId={result.serverId} jobId={result.checkJob} onReverted={setReverted} />}
      {result.notice && <p className="muted small">{result.notice}</p>}
      {result.outcomes.map((outcome) => {
        const revert = reverted.find((entry) => entry.plugin === outcome.plugin);
        return (
          <div key={outcome.plugin} className="result-row">
            <span>{outcome.plugin}</span>
            <span className="result-msg muted">{revert?.message ?? outcome.message}</span>
            {revert ? <Badge tone="danger">{revert.status === "success" ? "Zurückgesetzt" : "Fehler"}</Badge> : <StatusBadge status={outcome.status} />}
          </div>
        );
      })}
    </li>
  );
}
