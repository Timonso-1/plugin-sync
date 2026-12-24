import type { LucideIcon } from "lucide-react";
import type { Ability } from "@/lib/permissions";
import { Boxes, Cpu, GitPullRequest, History, LayoutDashboard, ListChecks, Puzzle, ScrollText, Server, Settings, ShieldCheck, Upload } from "./icons";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Nur sichtbar, wenn dieses Modul eingeschaltet ist. */
  module?: string;
  /** Nur sichtbar mit diesem Recht. Schützt nichts, das machen die Seiten selbst. */
  allowed?: (ability: Ability) => boolean;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const NAV: NavGroup[] = [
  { label: "Übersicht", items: [{ href: "/", label: "Dashboard", icon: LayoutDashboard }] },
  {
    label: "Verwaltung",
    items: [
      { href: "/deploy", label: "Deploy", icon: Upload, allowed: (ability) => ability.canSomewhere("deploy") },
      { href: "/plugins", label: "Plugins", icon: Puzzle },
      { href: "/servers", label: "Server", icon: Server },
      { href: "/installed", label: "Bestand", icon: Boxes },
      { href: "/software", label: "Server-Software", icon: Cpu, module: "server-updater" },
      { href: "/pr-servers", label: "PR-Testserver", icon: GitPullRequest, module: "pr-server", allowed: (ability) => ability.can("managePrServers") },
    ],
  },
  {
    label: "System",
    items: [
      { href: "/deployments", label: "Verlauf", icon: History },
      { href: "/jobs", label: "Aufgaben", icon: ListChecks, allowed: (ability) => ability.can("viewSystem") },
      { href: "/access", label: "Zugriff", icon: ShieldCheck, allowed: (ability) => ability.can("manageAccess") },
      { href: "/audit", label: "Protokoll", icon: ScrollText, allowed: (ability) => ability.can("viewSystem") },
      { href: "/settings", label: "Einstellungen", icon: Settings, allowed: (ability) => ability.can("manageSettings") },
    ],
  },
];

/** Gruppen und Einträge, die dieser Account sehen soll. */
export function visibleNav(ability: Ability, modules: string[]): NavGroup[] {
  return NAV.map((group) => ({
    ...group,
    items: group.items.filter((item) => (!item.module || modules.includes(item.module)) && (item.allowed?.(ability) ?? true)),
  })).filter((group) => group.items.length > 0);
}

export function findNav(pathname: string): { group: NavGroup; item: NavItem } | null {
  for (const group of NAV) {
    for (const item of group.items) {
      if (pathname === item.href || (item.href !== "/" && pathname.startsWith(`${item.href}/`))) return { group, item };
    }
  }
  return null;
}
