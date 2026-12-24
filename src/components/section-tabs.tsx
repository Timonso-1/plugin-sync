"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext } from "react";
import { findNav, type NavGroup } from "./nav";

/** Menü, wie es dieser Account sieht. */
export const NavContext = createContext<NavGroup[]>([]);

/** Reiter zwischen Seiten, die sich einen Menüeintrag teilen. */
export function SectionTabs() {
  const pathname = usePathname();
  const active = findNav(useContext(NavContext), pathname);
  if (!active?.item.pages || active.item.pages.length < 2) return null;
  return (
    <nav className="tabs" aria-label={active.item.label}>
      {active.item.pages.map((page) => (
        <Link key={page.href} href={page.href} aria-current={page === active.page ? "page" : undefined}>
          {page.label}
        </Link>
      ))}
    </nav>
  );
}
