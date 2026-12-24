import type { LucideIcon } from "lucide-react";
import type { Ability } from "@/lib/permissions";
import { GitPullRequest, History, LayoutDashboard, Puzzle, Server, Settings, ShieldCheck, Upload } from "./icons";

interface Visibility {
  /** Nur sichtbar, wenn dieses Modul eingeschaltet ist. */
  module?: string;
  /** Nur sichtbar mit diesem Recht. Schützt nichts, das machen die Seiten selbst. */
  allowed?: (ability: Ability) => boolean;
}

export interface NavPage extends Visibility {
  href: string;
  label: string;
}

/** Ein Eintrag im Menü. Zusammengehörige Seiten teilen sich einen und stehen dort als Reiter. */
export interface NavItem extends NavPage {
  icon: LucideIcon;
  pages?: NavPage[];
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

const NAV: NavGroup[] = [
  {
    label: "Verwalten",
    items: [
      { href: "/", label: "Dashboard", icon: LayoutDashboard },
      {
        href: "/servers",
        label: "Server",
        icon: Server,
        pages: [
          { href: "/servers", label: "Alle Server" },
          { href: "/software", label: "Paper und Velocity", module: "server-updater" },
        ],
      },
      {
        href: "/plugins",
        label: "Plugins",
        icon: Puzzle,
        pages: [
          { href: "/plugins", label: "Automatische Updates" },
          { href: "/installed", label: "Auf den Servern" },
        ],
      },
      { href: "/deploy", label: "Hochladen", icon: Upload, allowed: (ability) => ability.canSomewhere("deploy") },
      {
        href: "/pr-servers",
        label: "PR-Testserver",
        icon: GitPullRequest,
        module: "pr-server",
        allowed: (ability) => ability.can("managePrServers"),
      },
    ],
  },
  {
    label: "System",
    items: [
      {
        href: "/deployments",
        label: "Verlauf",
        icon: History,
        pages: [
          { href: "/deployments", label: "Installationen" },
          { href: "/backups", label: "Alte Versionen" },
          { href: "/jobs", label: "Hintergrund", allowed: (ability) => ability.can("viewSystem") },
          { href: "/audit", label: "Wer hat was getan", allowed: (ability) => ability.can("viewSystem") },
        ],
      },
      { href: "/access", label: "Zugriff", icon: ShieldCheck, allowed: (ability) => ability.can("manageAccess") },
      { href: "/settings", label: "Einstellungen", icon: Settings, allowed: (ability) => ability.can("manageSettings") },
    ],
  },
];

/** Gruppen, Einträge und Reiter, die dieser Account sehen soll. */
export function visibleNav(ability: Ability, modules: string[]): NavGroup[] {
  const visible = (entry: Visibility) => (!entry.module || modules.includes(entry.module)) && (entry.allowed?.(ability) ?? true);
  return NAV.map((group) => ({
    ...group,
    items: group.items.filter(visible).map((item) => ({ ...item, pages: item.pages?.filter(visible) })),
  })).filter((group) => group.items.length > 0);
}

/** Menüeintrag und Reiter zu einer Adresse. Auch Unterseiten wie /servers/1 gehören dazu. */
export function findNav(nav: NavGroup[], pathname: string): { item: NavItem; page: NavPage } | null {
  for (const item of nav.flatMap((group) => group.items)) {
    for (const page of item.pages ?? [item]) {
      if (pathname === page.href || (page.href !== "/" && pathname.startsWith(`${page.href}/`))) return { item, page };
    }
  }
  return null;
}
