import { redirect } from "next/navigation";
import { auth } from "@/auth";

/**
 * Muss in jeder Seite und jeder Server Action stehen. Das Layout allein reicht nicht:
 * Bei Client-Navigation rendert Next nur die Seite, die Prüfung im Layout läuft dann nicht mit.
 */
export async function requireUser() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  return session.user;
}
