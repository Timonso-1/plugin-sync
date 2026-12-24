import { downloadFile, listFiles } from "./pelican";

export interface LoadError {
  /** Plugin-Name (ggf. mit Version) oder Dateiname, wie er in der Meldung steht. */
  subject: string;
  line: string;
}

/**
 * Meldungen, mit denen Paper und Velocity ein nicht geladenes Plugin melden.
 * Quelle: SimplePluginManager, PaperPluginInstanceManager, ModernPluginLoadingStrategy und VelocityPluginManager.
 */
const PATTERNS = [
  /Error occurred(?: \(in the plugin loader\))? while enabling (.+?) \(Is it up to date\?\)/,
  /initializing (.+?) \(Is it up to date\?\)/,
  /Could not load (?:plugin )?'([^']+)'/,
  /Failed to run bootstrapper for (.+?)\. This plugin will not be loaded/,
  /Unable to load plugin ([^\s:]+(?: [^\s:]+)*?\.jar)/,
  /Can't load plugin (\S+) due to missing dependency/,
  /Can't create (?:module for )?plugin (\S+)/,
];

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m/g;

export function findLoadErrors(log: string): LoadError[] {
  const errors: LoadError[] = [];
  for (const raw of log.split(/\r?\n/)) {
    const line = raw.replace(ANSI, "");
    for (const pattern of PATTERNS) {
      const subject = line.match(pattern)?.[1];
      if (!subject) continue;
      errors.push({ subject: subject.split(/[\\/]/).pop()!.trim(), line: line.trim().slice(0, 400) });
      break;
    }
  }
  return errors;
}

export function concerns(error: LoadError, plugin: { plugin_name: string; file_name: string }): boolean {
  const subject = error.subject.toLowerCase();
  const name = plugin.plugin_name.toLowerCase();
  return subject === name || subject.startsWith(`${name} v`) || subject === plugin.file_name.toLowerCase();
}

const MAX_LOG_BYTES = 50 * 1024 * 1024;

/** Liest logs/latest.log. Gibt null zurück, wenn es die Datei nicht gibt oder sie zu groß ist. */
export async function readLatestLog(server: string, maxBytes = MAX_LOG_BYTES): Promise<string | null> {
  const file = (await listFiles(server, "/logs").catch(() => [])).find((entry) => entry.name === "latest.log");
  if (!file || file.size > maxBytes) return null;
  return (await downloadFile(server, "/logs/latest.log")).toString("utf8");
}
