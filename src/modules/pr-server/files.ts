import type { PrServerConfig } from "./config";
import type { Database } from "./panel";

export interface ServerFile {
  path: string;
  content: string;
}

/** Dateien, die vor dem ersten Start auf dem Testserver liegen müssen. */
export function buildFiles(config: PrServerConfig, title: string, database: Database | null): ServerFile[] {
  const motd = `PR-Testserver: ${title}`.replace(/[^\x20-\x7e]/g, "?").replace(/\\/g, "").slice(0, 100);
  const files: ServerFile[] = [
    { path: "/eula.txt", content: `eula=${config.acceptEula}\n` },
    {
      // Den Port trägt das Egg beim Start selbst ein
      path: "/server.properties",
      content: [
        "online-mode=true",
        "white-list=true",
        "enforce-whitelist=true",
        "enable-rcon=false",
        "max-players=10",
        "view-distance=6",
        "simulation-distance=5",
        `motd=${motd}`,
        "",
      ].join("\n"),
    },
    { path: "/whitelist.json", content: JSON.stringify(config.players, null, 2) },
  ];
  if (config.opPlayers) {
    const ops = config.players.map((player) => ({ ...player, level: 4, bypassesPlayerLimit: false }));
    files.push({ path: "/ops.json", content: JSON.stringify(ops, null, 2) });
  }
  const values: Record<string, string> = database
    ? {
        DB_HOST: database.host,
        DB_PORT: String(database.port),
        DB_NAME: database.name,
        DB_USER: database.user,
        DB_PASSWORD: database.password,
      }
    : {};
  for (const { path, content } of config.files) {
    files.push({
      path,
      content: content.replace(/\{\{(DB_[A-Z]+)\}\}/g, (placeholder, key: string) => {
        if (values[key] === undefined) throw new Error(`${path}: für ${placeholder} fehlt eine Testdatenbank`);
        return values[key];
      }),
    });
  }
  return files;
}
