/**
 * Rechte als Zeichenketten, geprüft auf dem Server und im Browser mit derselben Logik:
 *   pluginsync.server.<id oder *>.<aktion>   gilt für einen oder alle Server
 *   pluginsync.global.<aktion>               gilt für das ganze Panel
 *   pluginsync.*                             Administrator
 */

export const SERVER_ACTIONS = {
  view: "Ansehen",
  deploy: "Plugins installieren",
  rollback: "Versionen zurücksetzen",
  remove: "Plugins entfernen",
  restart: "Neu starten",
  edit: "Einstellungen ändern",
  software: "Paper und Velocity verwalten",
  configs: "Configs ansehen und ändern",
  console: "Konsole nutzen (darf damit alles)",
} as const;

export const GLOBAL_ACTIONS = {
  managePlugins: "Plugin-Quellen verwalten",
  manageServers: "Server anlegen und entfernen",
  managePrServers: "PR-Testserver verwalten",
  viewSystem: "Hintergrund und Änderungen im Verlauf ansehen",
  manageSettings: "Einstellungen und Module ändern",
  manageAccess: "Zugriff verwalten",
} as const;

export type ServerAction = keyof typeof SERVER_ACTIONS;
export type GlobalAction = keyof typeof GLOBAL_ACTIONS;
export type Action = ServerAction | GlobalAction;

export const ADMIN = "pluginsync.*";
export const isServerAction = (action: string): action is ServerAction => Object.hasOwn(SERVER_ACTIONS, action);
export const isGlobalAction = (action: string): action is GlobalAction => Object.hasOwn(GLOBAL_ACTIONS, action);

const serverPermission = (action: ServerAction, serverId: number | "*") => `pluginsync.server.${serverId}.${action}`;
const globalPermission = (action: GlobalAction) => `pluginsync.global.${action}`;

export interface Grant {
  action: string;
  /** null bedeutet alle Server, auch künftige. Bei Rechten fürs ganze Panel immer null. */
  server_id: number | null;
}

/** Unbekannte Aktionen, etwa nach einem Downgrade, ergeben kein Recht. */
export function toPermissions({ action, server_id }: Grant): string[] {
  if (isGlobalAction(action)) return [globalPermission(action)];
  if (!isServerAction(action)) return [];
  const target = server_id ?? "*";
  // Wer auf einem Server etwas tun darf, muss ihn auch sehen
  return [...new Set([serverPermission("view", target), serverPermission(action, target)])];
}

/** "*" steht für genau einen Abschnitt, am Ende für alle folgenden. */
function covers(granted: string, required: string): boolean {
  const have = granted.split(".");
  const need = required.split(".");
  const open = have.at(-1) === "*";
  if (open ? have.length > need.length : have.length !== need.length) return false;
  return have.every((part, index) => part === "*" || part === need[index]);
}

export class Ability {
  constructor(readonly permissions: readonly string[]) {}

  private has(permission: string): boolean {
    return this.permissions.some((granted) => covers(granted, permission));
  }

  get isAdmin(): boolean {
    return this.has(ADMIN);
  }

  /** Recht fürs ganze Panel. */
  can(action: GlobalAction): boolean {
    return this.has(globalPermission(action));
  }

  /** Recht auf einem Server. "*" verlangt es für alle Server. */
  canOn(action: ServerAction, serverId: number | "*"): boolean {
    if (serverId !== "*" && !Number.isSafeInteger(serverId)) return false;
    return this.has(serverPermission(action, serverId));
  }

  /** Ob es überhaupt einen Server gibt, auf dem das erlaubt ist. */
  canSomewhere(action: ServerAction): boolean {
    return this.permissions.some((granted) => {
      const parts = granted.split(".");
      return this.isAdmin || (parts[1] === "server" && parts[3] === action);
    });
  }

  filter<T extends { id: number }>(action: ServerAction, servers: T[]): T[] {
    return servers.filter((server) => this.canOn(action, server.id));
  }

  /** Verhindert, dass jemand Rechte vergibt oder entzieht, die er selbst nicht hat. */
  coversAll(permissions: string[]): boolean {
    return permissions.every((permission) => this.has(permission));
  }
}
