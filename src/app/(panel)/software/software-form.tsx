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
          <Pencil size={13} /> Einrichten
        </>
      }
      title={`Server-Software von ${props.serverName}`}
      action={configureSoftware.bind(null, props.serverId)}
    >
      <label className="field">
        <span>Software</span>
        <select name="project" defaultValue={props.project}>
          <option value="">Nicht überwachen</option>
          <option value="paper">Paper</option>
          <option value="velocity">Velocity</option>
        </select>
      </label>
      <Field label="JAR im Hauptordner" name="jar_name" defaultValue={props.jarName} className="mono" />
      <Toggle name="auto_update" checked={props.autoUpdate}>
        Neue Builds derselben Version automatisch installieren
      </Toggle>
    </FormDialog>
  );
}
