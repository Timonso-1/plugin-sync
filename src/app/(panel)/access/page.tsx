import { NoAccess } from "@/components/no-access";
import { PageHeader } from "@/components/ui";
import { isOwner, listAccessUsers, listGrants, listMembers, listRoles, ownerIds } from "@/lib/access";
import { listServers } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { formatRelative } from "@/lib/util";
import AccessView from "./access-view";

export const dynamic = "force-dynamic";
export const metadata = { title: "Zugriff" };

export default async function AccessPage() {
  const { ability, id: ownId, name: ownName } = await requireUser();
  if (!ability.can("manageAccess")) return <NoAccess />;
  const [roles, members, grants, users, servers] = await Promise.all([
    listRoles(),
    listMembers(),
    listGrants(),
    listAccessUsers(),
    listServers(),
  ]);
  const known = new Map(users.map((user) => [user.id, user]));

  return (
    <div className="page">
      <PageHeader title="Zugriff" subtitle="Wer sich anmelden darf und was er tun kann" />
      <AccessView
        servers={servers.map(({ id, name }) => ({ id, name }))}
        roles={roles.map((role) => ({
          id: role.id,
          name: role.name,
          description: role.description,
          isAdmin: Boolean(role.is_admin),
          members: members.filter((member) => member.role_id === role.id).map((member) => member.user_id),
          grants: grants.filter((grant) => grant.role_id === role.id),
        }))}
        people={[
          ...ownerIds().map((id) => ({
            id,
            name: known.get(id)?.name ?? (id === ownId ? ownName : id),
            isOwner: true,
            lastLogin: formatRelative(known.get(id)?.last_login ?? null),
            grants: [],
          })),
          ...users
            .filter((user) => user.invited && !isOwner(user.id))
            .map((user) => ({
              id: user.id,
              name: user.name,
              isOwner: false,
              lastLogin: formatRelative(user.last_login),
              grants: grants.filter((grant) => grant.user_id === user.id),
            })),
        ]}
      />
    </div>
  );
}
