"use client";

import { useState } from "react";
import { addRole, invite } from "@/app/access-actions";
import { Field } from "@/components/fields";
import { FormDialog } from "@/components/form-dialog";
import { Plus } from "@/components/icons";
import type { RoleItem } from "./types";

export function AddRoleDialog() {
  return (
    <FormDialog
      trigger={
        <>
          <Plus size={14} /> Rolle anlegen
        </>
      }
      title="Rolle anlegen"
      description="Rechte vergibst du danach mit einem Klick auf die Rolle."
      action={addRole}
      submitLabel="Anlegen"
    >
      <Field label="Name" name="name" required maxLength={64} placeholder="Tester" />
      <Field label="Beschreibung" name="description" maxLength={255} placeholder="Darf Plugins auf Test02 ausprobieren" />
    </FormDialog>
  );
}

export function InviteDialog({ roles }: { roles: RoleItem[] }) {
  return (
    <FormDialog
      trigger={
        <>
          <Plus size={14} /> Person freigeben
        </>
      }
      title="Person freigeben"
      description="Danach kann sie sich mit diesem Account anmelden."
      action={invite}
      submitLabel="Freigeben"
    >
      <InviteFields roles={roles} />
    </FormDialog>
  );
}

function InviteFields({ roles }: { roles: RoleItem[] }) {
  const [provider, setProvider] = useState<"github" | "discord">("github");
  return (
    <>
      <input type="hidden" name="provider" value={provider} />
      <div className="segmented">
        {(["github", "discord"] as const).map((entry) => (
          <button
            key={entry}
            type="button"
            aria-pressed={provider === entry}
            className={provider === entry ? "is-on" : undefined}
            onClick={() => setProvider(entry)}
          >
            {entry === "github" ? "GitHub" : "Discord"}
          </button>
        ))}
      </div>
      {provider === "github" ? (
        <Field key="github" label="GitHub-Name" name="account" required placeholder="octocat" hint="Gespeichert wird die ID, eine spätere Umbenennung stört nicht" />
      ) : (
        <Field
          key="discord"
          label="Discord-ID"
          name="account"
          required
          inputMode="numeric"
          className="mono"
          placeholder="000000000000000000"
          hint="Entwicklermodus einschalten, dann Rechtsklick auf das Profil und ID kopieren"
        />
      )}
      <Field label="Anzeigename" name="name" maxLength={100} hint="Optional, wird bei der Anmeldung durch den Namen im Profil ersetzt" />
      <label className="field">
        <span>Rolle</span>
        <select name="role" defaultValue={roles.find((role) => role.name === "Zuschauer")?.id ?? ""}>
          <option value="">Noch keine</option>
          {roles.map((role) => (
            <option key={role.id} value={role.id}>
              {role.name}
            </option>
          ))}
        </select>
        <small>Ohne Rolle und zusätzliche Rechte sieht die Person nur einen Hinweis</small>
      </label>
    </>
  );
}
