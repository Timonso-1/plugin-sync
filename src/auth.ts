import NextAuth from "next-auth";
import Discord from "next-auth/providers/discord";
import GitHub from "next-auth/providers/github";
import { splitList } from "@/lib/util";

const allowedUsers = new Set(splitList(process.env.ALLOWED_USERS));

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [GitHub, Discord],
  trustHost: true,
  pages: { signIn: "/login", error: "/login" },
  callbacks: {
    // Nur explizit freigegebene Accounts, Format provider:accountId
    signIn({ account }) {
      if (!account) return false;
      return allowedUsers.has(`${account.provider}:${account.providerAccountId}`);
    },
    // Wer aus ALLOWED_USERS entfernt wird, verliert den Zugriff sofort und nicht erst mit Ablauf der Sitzung
    jwt({ token, account }) {
      if (account) token.accountKey = `${account.provider}:${account.providerAccountId}`;
      return typeof token.accountKey === "string" && allowedUsers.has(token.accountKey) ? token : null;
    },
  },
});
