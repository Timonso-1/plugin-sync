import NextAuth from "next-auth";
import Discord from "next-auth/providers/discord";
import GitHub from "next-auth/providers/github";
import { mayLogin, rememberLogin } from "@/lib/access";
import { audit } from "@/lib/audit";

const DAY = 24 * 60 * 60;

/** Ein Ausfall des Protokolls soll niemanden aussperren, der den Fehler beheben könnte. */
async function recordLogin(id: string, name: string | null | undefined, allowed: boolean) {
  try {
    await audit({ id, name }, allowed ? "login.ok" : "login.denied");
    if (allowed) await rememberLogin(id, name ?? id);
  } catch (error) {
    console.error("[auth] Anmeldung nicht protokolliert:", error);
  }
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [GitHub, Discord],
  trustHost: true,
  // Verlängert sich bei Nutzung. Wer eine Woche nicht da war, meldet sich neu an.
  session: { strategy: "jwt", maxAge: 7 * DAY },
  pages: { signIn: "/login", error: "/login" },
  callbacks: {
    // Nur Accounts aus ALLOWED_USERS oder im Panel freigegebene
    async signIn({ account, user }) {
      if (!account) return false;
      const key = `${account.provider}:${account.providerAccountId}`;
      const allowed = await mayLogin(key);
      await recordLogin(key, user.name, allowed);
      return allowed;
    },
    // Wer entfernt wird, verliert den Zugriff sofort und nicht erst mit Ablauf der Sitzung
    async jwt({ token, account }) {
      if (account) token.accountKey = `${account.provider}:${account.providerAccountId}`;
      return typeof token.accountKey === "string" && (await mayLogin(token.accountKey)) ? token : null;
    },
    session({ session, token }) {
      if (typeof token.accountKey === "string") session.user.id = token.accountKey;
      return session;
    },
  },
});
