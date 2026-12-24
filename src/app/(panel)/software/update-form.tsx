"use client";

import { useState, useTransition, type FormEvent } from "react";
import { updateSoftwareNow } from "@/app/module-actions";
import type { Confirm } from "@/components/confirm-dialog";
import { SubmitButton } from "@/components/submit-button";
import { useResultToast } from "@/components/toast";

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
  const show = useResultToast();
  const [version, setVersion] = useState(current ?? "");
  const [pending, startTransition] = useTransition();
  const isChange = version !== current;
  const options = current && !versions.includes(current) ? [current, ...versions] : versions;

  const confirm: Confirm = isChange
    ? {
        title: `${serverName} auf ${version} umstellen?`,
        text: (
          <>
            <p>Das ist ein Versionswechsel, die Welt wird dabei umgewandelt.</p>
            <p>
              Vorher wird ein Backup erstellt. Scheitert der Start, löscht Pelican alle Dateien des Servers und spielt
              dieses Backup zurück.
            </p>
          </>
        ),
        label: "Version wechseln",
        danger: true,
        typeToConfirm: serverName,
      }
    : {
        title: `${serverName} aktualisieren?`,
        text: `Installiert den neuesten Build von ${version}. Vorher wird ein Backup erstellt, danach startet der Server neu.`,
        label: "Installieren",
      };

  // Kein action-Attribut: React setzt das Formular danach zurück, die Auswahl zeigte dann nicht mehr die gewählte Version
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    startTransition(async () => show(await updateSoftwareNow(serverId, null, form)));
  };

  return (
    <form className="chip-form" onSubmit={submit}>
      <select
        name="version"
        required
        value={version}
        onChange={(event) => setVersion(event.target.value)}
        aria-label={`Version für ${serverName}`}
      >
        {!current && <option value="">Version wählen</option>}
        {options.map((entry) => (
          <option key={entry} value={entry}>
            {entry}
            {entry === current ? " (installiert)" : ""}
          </option>
        ))}
      </select>
      <SubmitButton size="sm" variant="secondary" confirm={confirm} busy={pending}>
        {isChange ? "Version wechseln" : "Neuesten Build installieren"}
      </SubmitButton>
    </form>
  );
}
