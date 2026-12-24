"use client";

import { useState, useTransition, type FormEvent, type ReactNode } from "react";
import { addMemberTo, grant, revoke, setMembership } from "@/app/access-actions";
import type { FormState } from "@/app/actions";
import { ActionButton } from "@/components/action-button";
import { Dialog } from "@/components/dialog";
import { Plus, ShieldCheck, Users, X } from "@/components/icons";
import { SubmitButton } from "@/components/submit-button";
import { Alert, Badge } from "@/components/ui";
import type { GrantOwner } from "@/lib/access";
import { GLOBAL_ACTIONS, isGlobalAction, isServerAction, SERVER_ACTIONS } from "@/lib/permissions";
import type { AccessData, GrantItem, PersonItem, RoleItem } from "./types";

type Servers = AccessData["servers"];

export function ManageRoleDialog({ role, data, onClose }: { role: RoleItem; data: AccessData; onClose: () => void }) {
  const members = data.people.filter((person) => role.members.includes(person.id));
  const others = data.people.filter((person) => !person.isOwner && !role.members.includes(person.id));

  return (
    <Dialog title={role.name} description={role.description} size="lg" onClose={onClose}>
      <Tabs
        tabs={[
          {
            key: "grants",
            label: "Rechte",
            icon: <ShieldCheck size={14} />,
            content: role.isAdmin ? (
              <Alert tone="info">Administratoren dürfen alles, auch was später dazukommt.</Alert>
            ) : (
              <Grants owner={{ roleId: role.id }} grants={role.grants} servers={data.servers} />
            ),
          },
          {
            key: "members",
            label: "Personen",
            icon: <Users size={14} />,
            content: (
              <>
                <ItemList empty="Noch niemand hat diese Rolle.">
                  {members.map((person) => (
                    <li key={person.id}>
                      <div className="cell-main">
                        <strong>{person.name}</strong>
                        <span className="mono">{person.id}</span>
                      </div>
                      <ActionButton
                        action={setMembership.bind(null, role.id, person.id, false)}
                        variant="ghost"
                        title={`${person.name} die Rolle entziehen`}
                      >
                        <X size={14} />
                      </ActionButton>
                    </li>
                  ))}
                </ItemList>
                {others.length > 0 && (
                  <InlineForm action={addMemberTo.bind(null, role.id)} submit="Hinzufügen">
                    <select name="user" aria-label="Person" defaultValue="">
                      <option value="" disabled>
                        Person auswählen
                      </option>
                      {others.map((person) => (
                        <option key={person.id} value={person.id}>
                          {person.name}
                        </option>
                      ))}
                    </select>
                  </InlineForm>
                )}
              </>
            ),
          },
        ]}
      />
    </Dialog>
  );
}

export function ManagePersonDialog({ person, data, onClose }: { person: PersonItem; data: AccessData; onClose: () => void }) {
  return (
    <Dialog title={person.name} description={<span className="mono">{person.id}</span>} size="lg" onClose={onClose}>
      <Tabs
        tabs={[
          {
            key: "roles",
            label: "Rollen",
            icon: <Users size={14} />,
            content: (
              <ItemList empty="Es gibt noch keine Rollen.">
                {data.roles.map((role) => {
                  const member = role.members.includes(person.id);
                  return (
                    <li key={role.id}>
                      <div className="cell-main">
                        <strong>{role.name}</strong>
                        {role.description && <span>{role.description}</span>}
                      </div>
                      <ActionButton
                        action={setMembership.bind(null, role.id, person.id, !member)}
                        variant={member ? "secondary" : "ghost"}
                      >
                        <span className={`dot${member ? " dot-on" : ""}`} /> {member ? "Hat die Rolle" : "Zuweisen"}
                      </ActionButton>
                    </li>
                  );
                })}
              </ItemList>
            ),
          },
          {
            key: "grants",
            label: "Zusätzliche Rechte",
            icon: <ShieldCheck size={14} />,
            content: <Grants owner={{ userId: person.id }} grants={person.grants} servers={data.servers} />,
          },
        ]}
      />
    </Dialog>
  );
}

function Grants({ owner, grants, servers }: { owner: GrantOwner; grants: GrantItem[]; servers: Servers }) {
  const [action, setAction] = useState<string>("deploy");
  const needsServer = isServerAction(action);

  return (
    <>
      <ItemList empty="Noch keine Rechte.">
        {grants.map((entry) => (
          <li key={entry.id}>
            <span className="badges">
              <strong>{actionLabel(entry.action)}</strong>
              <Badge tone={entry.server_id === null ? "info" : "neutral"}>{targetLabel(entry, servers)}</Badge>
            </span>
            <ActionButton action={revoke.bind(null, entry.id)} variant="ghost" title={`${actionLabel(entry.action)} entziehen`}>
              <X size={14} />
            </ActionButton>
          </li>
        ))}
      </ItemList>
      <InlineForm action={grant.bind(null, owner)} submit="Recht vergeben">
        <select name="action" aria-label="Recht" value={action} onChange={(event) => setAction(event.target.value)}>
          <optgroup label="Auf Servern">
            {Object.entries(SERVER_ACTIONS).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </optgroup>
          <optgroup label="Im ganzen Panel">
            {Object.entries(GLOBAL_ACTIONS).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </optgroup>
        </select>
        {needsServer && (
          <select name="server" aria-label="Server" required defaultValue="">
            <option value="" disabled>
              Server auswählen
            </option>
            <option value="all">Alle Server</option>
            {servers.map((server) => (
              <option key={server.id} value={server.id}>
                {server.name}
              </option>
            ))}
          </select>
        )}
      </InlineForm>
    </>
  );
}

function actionLabel(action: string): string {
  if (isServerAction(action)) return SERVER_ACTIONS[action];
  return isGlobalAction(action) ? GLOBAL_ACTIONS[action] : action;
}

function targetLabel(entry: GrantItem, servers: Servers): string {
  if (isGlobalAction(entry.action)) return "Ganzes Panel";
  if (entry.server_id === null) return "Alle Server";
  return servers.find((server) => server.id === entry.server_id)?.name ?? `Server ${entry.server_id}`;
}

function ItemList({ empty, children }: { empty: string; children: ReactNode[] }) {
  if (!children.length) return <p className="muted">{empty}</p>;
  return <ul className="item-list">{children}</ul>;
}

/** Kleines Formular im Dialog. Meldungen stehen hier direkt darunter, denn Toasts liegen hinter dem Dialog. */
function InlineForm({
  action,
  submit,
  children,
}: {
  action: (previous: FormState, form: FormData) => Promise<FormState>;
  submit: string;
  children: ReactNode;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // Kein action-Attribut: React setzt das Formular danach zurück, gesteuerte Felder zeigten dann nicht mehr ihren Zustand
  const submitForm = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    startTransition(async () => setError((await action(null, form))?.error ?? null));
  };

  return (
    <form className="inline-form" onSubmit={submitForm}>
      <div>
        {children}
        <SubmitButton variant="secondary" busy={pending}>
          <Plus size={14} /> {submit}
        </SubmitButton>
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
    </form>
  );
}

function Tabs({ tabs }: { tabs: { key: string; label: string; icon: ReactNode; content: ReactNode }[] }) {
  const [active, setActive] = useState(tabs[0].key);
  return (
    <div className="dialog-body form">
      <div className="segmented">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            aria-pressed={tab.key === active}
            className={tab.key === active ? "is-on" : undefined}
            onClick={() => setActive(tab.key)}
          >
            {tab.icon} {tab.label}
          </button>
        ))}
      </div>
      {tabs.find((tab) => tab.key === active)?.content}
    </div>
  );
}
