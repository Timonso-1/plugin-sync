import type { ReactNode } from "react";
import { signOut } from "@/auth";
import { NoAccess } from "@/components/no-access";
import { PanelShell } from "@/components/panel-shell";
import { requireUser } from "@/lib/session";
import { enabledModules } from "@/modules/config";

export default async function PanelLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();

  async function signOutAction() {
    "use server";
    await signOut({ redirectTo: "/login" });
  }

  return (
    <PanelShell
      user={{ name: user.name, email: user.email, image: user.image }}
      permissions={user.ability.permissions}
      modules={await enabledModules()}
      signOutAction={signOutAction}
    >
      {user.ability.permissions.length > 0 ? (
        children
      ) : (
        <NoAccess>Dein Account ist freigegeben, hat aber noch keine Rolle.</NoAccess>
      )}
    </PanelShell>
  );
}
