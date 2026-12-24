"use client";

import { useState } from "react";
import { removePerson, removeRole } from "@/app/access-actions";
import { ActionButton } from "@/components/action-button";
import { DataTable } from "@/components/data-table";
import { ShieldCheck, Trash2, User, Users } from "@/components/icons";
import { StatContent } from "@/components/stat-cards";
import { Badge, Card, Empty } from "@/components/ui";
import { AddRoleDialog, InviteDialog } from "./access-dialogs";
import { ManagePersonDialog, ManageRoleDialog } from "./manage-dialogs";
import type { AccessData, PersonItem, RoleItem } from "./types";

export default function AccessView({ roles, people, servers }: AccessData) {
  const [section, setSection] = useState<"people" | "roles">("people");
  // Nur die ID merken: Nach jeder Änderung kommen frische Daten vom Server
  const [managing, setManaging] = useState<string | number | null>(null);
  const data = { roles, people, servers };
  const role = section === "roles" ? roles.find((entry) => entry.id === managing) : undefined;
  const person = section === "people" ? people.find((entry) => entry.id === managing) : undefined;
  const close = () => setManaging(null);

  return (
    <>
      <div className="stat-cards" data-count={2} role="group" aria-label="Bereich">
        <button type="button" className="stat-card" aria-pressed={section === "people"} onClick={() => setSection("people")}>
          <StatContent label="Personen" value={people.length} icon={<User size={18} />} tone="info" />
        </button>
        <button type="button" className="stat-card" aria-pressed={section === "roles"} onClick={() => setSection("roles")}>
          <StatContent label="Rollen" value={roles.length} icon={<ShieldCheck size={18} />} tone="accent" />
        </button>
      </div>

      {section === "people" ? <PeopleCard {...data} onManage={setManaging} /> : <RolesCard roles={roles} onManage={setManaging} />}
      {role && <ManageRoleDialog role={role} data={data} onClose={close} />}
      {person && !person.isOwner && <ManagePersonDialog person={person} data={data} onClose={close} />}
    </>
  );
}

function PeopleCard({ people, roles, onManage }: AccessData & { onManage: (id: string | number) => void }) {
  const rolesOf = (person: PersonItem) => roles.filter((role) => role.members.includes(person.id));
  return (
    <Card
      title="Personen"
      subtitle="Accounts aus ALLOWED_USERS sind immer Administrator und lassen sich nur dort ändern"
      action={<InviteDialog roles={roles} />}
      flush
    >
      <DataTable
        searchLabel="Person suchen"
        onRowClick={onManage}
        columns={[
          { key: "name", label: "Person", sortable: true },
          { key: "roles", label: "Rollen" },
          { key: "grants", label: "Einzelrechte", sortable: true, wide: true },
          { key: "login", label: "Letzte Anmeldung", wide: true },
          { key: "actions", label: "", align: "end" },
        ]}
        rows={people.map((person) => ({
          id: person.id,
          text: `${person.name} ${person.id}`,
          sort: { name: person.name, grants: person.grants.length },
          cells: {
            name: (
              <div className="cell-main">
                <strong>{person.name}</strong>
                <span className="mono">{person.id}</span>
              </div>
            ),
            roles: person.isOwner ? (
              <Badge tone="success">Administrator (ALLOWED_USERS)</Badge>
            ) : rolesOf(person).length ? (
              <span className="badges">
                {rolesOf(person).map((role) => (
                  <Badge key={role.id} tone={role.isAdmin ? "success" : "neutral"}>
                    {role.name}
                  </Badge>
                ))}
              </span>
            ) : (
              <span className="faint">keine</span>
            ),
            grants: person.isOwner ? null : person.grants.length,
            login: <span className="muted">{person.lastLogin}</span>,
            actions: !person.isOwner && (
              <ActionButton
                action={removePerson.bind(null, person.id)}
                variant="ghost"
                title={`${person.name} Zugang entziehen`}
                confirm={{
                  title: `${person.name} den Zugang entziehen?`,
                  text: "Die Person wird sofort abgemeldet und verliert alle Rollen und Einzelrechte.",
                  label: "Zugang entziehen",
                  danger: true,
                }}
              >
                <Trash2 size={14} />
              </ActionButton>
            ),
          },
        }))}
        empty={<Empty icon={<Users size={20} />} title="Noch niemand" />}
      />
    </Card>
  );
}

function RolesCard({ roles, onManage }: { roles: RoleItem[]; onManage: (id: string | number) => void }) {
  return (
    <Card title="Rollen" subtitle="Eine Rolle bündelt Rechte für mehrere Personen" action={<AddRoleDialog />} flush>
      <DataTable
        onRowClick={onManage}
        columns={[
          { key: "name", label: "Rolle", sortable: true },
          { key: "members", label: "Personen", sortable: true, wide: true },
          { key: "grants", label: "Rechte", sortable: true },
          { key: "actions", label: "", align: "end" },
        ]}
        rows={roles.map((role) => ({
          id: role.id,
          sort: { name: role.name, members: role.members.length, grants: role.isAdmin ? 999 : role.grants.length },
          cells: {
            name: (
              <div className="cell-main">
                <strong>{role.name}</strong>
                {role.description && <span>{role.description}</span>}
              </div>
            ),
            members: role.members.length,
            grants: role.isAdmin ? <Badge tone="success">Alle</Badge> : role.grants.length,
            actions: !role.isAdmin && (
              <ActionButton
                action={removeRole.bind(null, role.id)}
                variant="ghost"
                title={`${role.name} löschen`}
                confirm={{
                  title: `Rolle ${role.name} löschen?`,
                  text:
                    role.members.length === 0
                      ? "Niemand hat diese Rolle."
                      : `${role.members.length === 1 ? "Eine Person verliert" : `${role.members.length} Personen verlieren`} die Rechte daraus.`,
                  label: "Löschen",
                  danger: true,
                }}
              >
                <Trash2 size={14} />
              </ActionButton>
            ),
          },
        }))}
        empty={<Empty icon={<ShieldCheck size={20} />} title="Keine Rollen" />}
      />
    </Card>
  );
}
