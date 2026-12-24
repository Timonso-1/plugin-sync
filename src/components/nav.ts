import type { LucideIcon } from "lucide-react";
import { Boxes, Cpu, GitPullRequest, History, LayoutDashboard, ListChecks, Puzzle, ScrollText, Server, Settings, Upload } from "./icons";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Nur sichtbar, wenn dieses Modul eingeschaltet ist. */
  module?: string;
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
      { href: "/deploy", label: "Deploy", icon: Upload },
      { href: "/plugins", label: "Plugins", icon: Puzzle },
      { href: "/servers", label: "Server", icon: Server },
      { href: "/installed", label: "Bestand", icon: Boxes },
      { href: "/software", label: "Server-Software", icon: Cpu, module: "server-updater" },
      { href: "/pr-servers", label: "PR-Testserver", icon: GitPullRequest, module: "pr-server" },
    ],
  },
  {
    label: "System",
    items: [
      { href: "/deployments", label: "Verlauf", icon: History },
      { href: "/jobs", label: "Aufgaben", icon: ListChecks },
      { href: "/audit", label: "Protokoll", icon: ScrollText },
      { href: "/settings", label: "Einstellungen", icon: Settings },
    ],
  },
];

export function findNav(pathname: string): { group: NavGroup; item: NavItem } | null {
  for (const group of NAV) {
    for (const item of group.items) {
      if (pathname === item.href || (item.href !== "/" && pathname.startsWith(`${item.href}/`))) return { group, item };
    }
  }
  return null;
}
