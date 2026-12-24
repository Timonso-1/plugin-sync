"use client";

import { configureSoftware } from "@/app/module-actions";
import { Field, Toggle } from "@/components/fields";
import { FormDialog } from "@/components/form-dialog";
import { Pencil } from "@/components/icons";

export default function SoftwareForm(props: {
  serverId: number;
  serverName: string;
  project: string;
  jarName: string;
  autoUpdate: boolean;
}) {
  return (
    <FormDialog
      trigger={
        <>
          <Pencil size={13} /> {props.project ? "Bearbeiten" : "Einrichten"}
        </>
      }
      title={`Paper oder Velocity auf ${props.serverName}`}
      action={configureSoftware.bind(null, props.serverId)}
    >
      <label className="field">
        <span>Was läuft auf dem Server?</span>
        <select name="project" defaultValue={props.project}>
          <option value="">Nicht aktuell halten</option>
          <option value="paper">Paper</option>
          <option value="velocity">Velocity</option>
        </select>
      </label>
      <Field label="Name der Server-JAR" name="jar_name" defaultValue={props.jarName} className="mono" hint="Liegt im Hauptordner des Servers, meist server.jar" />
      <Toggle name="auto_update" checked={props.autoUpdate}>
        Neue Builds derselben Version automatisch installieren
      </Toggle>
    </FormDialog>
  );
}
