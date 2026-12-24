"use client";

import { useActionState, useState } from "react";
import type { FormState } from "@/app/actions";
import { updateSoftwareNow } from "@/app/module-actions";
import { SubmitButton } from "@/components/submit-button";

export default function UpdateForm({
  serverId,
  serverName,
  current,
  versions,
}: {
  serverId: number;
  serverName: string;
  current: string | null;
  versions: string[];
}) {
  const [state, action] = useActionState<FormState, FormData>(updateSoftwareNow.bind(null, serverId), null);
  const [version, setVersion] = useState(current ?? "");
  const isChange = version !== current;
  const options = current && !versions.includes(current) ? [current, ...versions] : versions;

  return (
    <form action={action} className="chip-form software-update">
      <select name="version" value={version} onChange={(event) => setVersion(event.target.value)} aria-label="Version">
        {!current && <option value="">Version wählen</option>}
        {options.map((entry) => (
          <option key={entry} value={entry}>
            {entry}
            {entry === current ? " (installiert)" : ""}
          </option>
        ))}
      </select>
      <SubmitButton
        size="sm"
        variant="secondary"
        confirm={
          isChange
            ? `${serverName} auf ${version} umstellen? Das ist ein Versionswechsel, die Welt wird dabei umgewandelt. Scheitert der Start, werden alle Dateien aus dem vorher erstellten Backup wiederhergestellt.`
            : `${serverName} auf den neuesten Build von ${version} bringen? Vorher wird ein Backup erstellt, danach startet der Server neu.`
        }
      >
        {isChange ? "Version wechseln" : "Neuesten Build installieren"}
      </SubmitButton>
      {state && <span className={state.error ? "text-danger small" : "muted small"}>{state.error ?? state.ok}</span>}
    </form>
  );
}
