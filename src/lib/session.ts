import { redirect } from "next/navigation";
import { cache } from "react";
import { auth } from "@/auth";
import { permissionsOf } from "./access";
import { Ability, type GlobalAction, type ServerAction } from "./permissions";

export interface PanelUser {
  id: string;
  name: string;
  email: string | null;
  image: string | null;
  ability: Ability;
}

export const DENIED = { error: "Dazu fehlt dir das Recht." };

/** Der angemeldete Account mit seinen Rechten, frisch aus der Datenbank. */
export const currentUser = cache(async (): Promise<PanelUser | null> => {
  const user = (await auth())?.user;
  if (!user?.id) return null;
  return {
    id: user.id,
    name: user.name ?? "Unbekannt",
    email: user.email ?? null,
    image: user.image ?? null,
    ability: new Ability(await permissionsOf(user.id)),
  };
});

/**
 * Muss in jeder Seite stehen. Das Layout allein reicht nicht:
 * Bei Client-Navigation rendert Next nur die Seite, die Prüfung im Layout läuft dann nicht mit.
 */
export async function requireUser(): Promise<PanelUser> {
  return (await currentUser()) ?? redirect("/login");
}

/**
 * Muss am Anfang jeder Server Action stehen. Gibt null zurück, wenn das Recht fehlt.
 * Ausgeblendete Buttons sind kein Schutz, jede Action lässt sich direkt aufrufen.
 */
export async function authorize(action: GlobalAction): Promise<PanelUser | null> {
  const user = await requireUser();
  return user.ability.can(action) ? user : null;
}

/** Wie authorize, für einen oder alle Server. */
export async function authorizeOn(action: ServerAction, serverId: number | "*"): Promise<PanelUser | null> {
  const user = await requireUser();
  return user.ability.canOn(action, serverId) ? user : null;
}
