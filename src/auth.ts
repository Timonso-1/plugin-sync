import NextAuth from "next-auth";
import Discord from "next-auth/providers/discord";
import GitHub from "next-auth/providers/github";
import { audit } from "@/lib/audit";
import { splitList } from "@/lib/util";

const allowedUsers = new Set(splitList(process.env.ALLOWED_USERS));
const DAY = 24 * 60 * 60;

/** Ein Ausfall des Protokolls soll niemanden aussperren, der den Fehler beheben könnte. */
async function auditLogin(id: string, name: string | null | undefined, allowed: boolean) {
  await audit({ id, name }, allowed ? "login.ok" : "login.denied").catch((error) =>
    console.error("[auth] Anmeldung nicht protokolliert:", error),
  );
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [GitHub, Discord],
  trustHost: true,
  // Verlängert sich bei Nutzung. Wer eine Woche nicht da war, meldet sich neu an.
  session: { strategy: "jwt", maxAge: 7 * DAY },
  pages: { signIn: "/login", error: "/login" },
  callbacks: {
    // Nur explizit freigegebene Accounts, Format provider:accountId
    async signIn({ account, user }) {
      if (!account) return false;
      const key = `${account.provider}:${account.providerAccountId}`;
      const allowed = allowedUsers.has(key);
      await auditLogin(key, user.name, allowed);
      return allowed;
    },
    // Wer aus ALLOWED_USERS entfernt wird, verliert den Zugriff sofort und nicht erst mit Ablauf der Sitzung
    jwt({ token, account }) {
      if (account) token.accountKey = `${account.provider}:${account.providerAccountId}`;
      return typeof token.accountKey === "string" && allowedUsers.has(token.accountKey) ? token : null;
    },
    session({ session, token }) {
      if (typeof token.accountKey === "string") session.user.id = token.accountKey;
      return session;
    },
  },
});
