import { splitList } from "./util";

type Env = Record<string, string | undefined>;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function urlProblem(name: string, value: string | undefined): string | null {
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return `${name} ist keine gültige URL`;
  }
  if (url.protocol === "https:" || LOCAL_HOSTS.has(url.hostname)) return null;
  return `${name} nutzt kein https, Zugangsdaten gehen unverschlüsselt durchs Netz`;
}

/** Fehlende oder unsichere Einstellungen. Die Meldungen enthalten nie einen Wert. */
export function envProblems(env: Env = process.env): string[] {
  const problems: (string | null)[] = ["DATABASE_URL", "AUTH_SECRET", "PELICAN_URL", "PELICAN_API_KEY"].map((name) =>
    env[name] ? null : `${name} fehlt`,
  );
  if (env.AUTH_SECRET && env.AUTH_SECRET.length < 32) {
    problems.push("AUTH_SECRET ist kürzer als 32 Zeichen, neu erzeugen mit: npx auth secret");
  }

  const users = splitList(env.ALLOWED_USERS);
  if (!users.length) problems.push("ALLOWED_USERS ist leer, niemand kann sich anmelden");
  const invalid = users.filter((user) => !/^(github|discord):\d+$/.test(user)).length;
  if (invalid) problems.push(`ALLOWED_USERS: ${invalid} Einträge haben nicht das Format github:123 oder discord:123`);

  problems.push(urlProblem("PELICAN_URL", env.PELICAN_URL), urlProblem("AUTH_URL", env.AUTH_URL));
  if (env.GITHUB_WEBHOOK_SECRET && env.GITHUB_WEBHOOK_SECRET.length < 20) {
    problems.push("GITHUB_WEBHOOK_SECRET ist kürzer als 20 Zeichen und damit leichter zu erraten");
  }
  return problems.filter((problem) => problem !== null);
}

export function reportEnvProblems(scope: string): void {
  for (const problem of envProblems()) console.warn(`[${scope}] Konfiguration: ${problem}`);
}
