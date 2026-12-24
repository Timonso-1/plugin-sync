"use client";

import { ChevronRight, ChevronsUpDown, LogOut, PanelLeft, PackageCheck } from "@/components/icons";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Ability } from "@/lib/permissions";
import { findNav, visibleNav } from "./nav";
import { NavContext } from "./section-tabs";
import { ToastProvider } from "./toast";

export interface ShellUser {
  name: string;
  email: string | null;
  image: string | null;
}

const STORAGE_KEY = "plugin-sync:sidebar";

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "collapsed";
  } catch {
    return false;
  }
}

function writeCollapsed(collapsed: boolean) {
  try {
    window.localStorage.setItem(STORAGE_KEY, collapsed ? "collapsed" : "open");
  } catch {
    // Speicher nicht verfügbar, Zustand bleibt nur für diese Sitzung
  }
}

export function PanelShell({
  user,
  modules,
  permissions,
  signOutAction,
  children,
}: {
  user: ShellUser;
  /** Eingeschaltete Module. */
  modules: string[];
  permissions: readonly string[];
  signOutAction: () => Promise<void>;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => setCollapsed(readCollapsed()), []);
  useEffect(() => setMobileOpen(false), [pathname]);

  const toggleSidebar = () => {
    if (window.matchMedia("(max-width: 900px)").matches) {
      setMobileOpen((open) => !open);
      return;
    }
    setCollapsed((value) => {
      writeCollapsed(!value);
      return !value;
    });
  };

  const nav = useMemo(() => visibleNav(new Ability(permissions), modules), [permissions, modules]);
  const active = findNav(nav, pathname);
  const hasPages = (active?.item.pages?.length ?? 0) > 1;
  const isExact = active?.page.href === pathname;

  return (
    <div className={`shell${collapsed ? " is-collapsed" : ""}${mobileOpen ? " is-mobile-open" : ""}`}>
      <aside className="sidebar">
        <Link href="/" className="brand">
          <span className="brand-mark">
            <PackageCheck size={18} />
          </span>
          <span className="brand-text">
            <strong>PluginSync</strong>
            <span>Deploy Panel</span>
          </span>
        </Link>

        <nav className="sidebar-nav">
          {nav.map((group) => (
            <div key={group.label} className="nav-group">
              <span className="nav-group-label">{group.label}</span>
              {group.items.map((item) => {
                const Icon = item.icon;
                const isActive = active?.item === item;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`nav-item${isActive ? " is-active" : ""}`}
                    title={item.label}
                    aria-current={isActive ? "page" : undefined}
                  >
                    <Icon size={16} />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        <UserMenu user={user} signOutAction={signOutAction} />
      </aside>

      <button type="button" className="sidebar-backdrop" aria-label="Menü schließen" onClick={() => setMobileOpen(false)} />

      <div className="inset">
        <header className="topbar">
          <button type="button" className="icon-btn" onClick={toggleSidebar} aria-label="Seitenleiste umschalten">
            <PanelLeft size={16} />
          </button>
          <span className="topbar-divider" />
          <nav className="breadcrumb" aria-label="Brotkrumen">
            {active ? (
              <>
                <Link href={active.item.href} aria-current={!hasPages && isExact ? "page" : undefined}>
                  {active.item.label}
                </Link>
                {hasPages && (
                  <>
                    <ChevronRight size={14} className="muted" />
                    <Link href={active.page.href} aria-current={isExact ? "page" : undefined}>
                      {active.page.label}
                    </Link>
                  </>
                )}
              </>
            ) : (
              <span>PluginSync</span>
            )}
          </nav>
        </header>
        <main className="content">
          <NavContext.Provider value={nav}>
            <ToastProvider>{children}</ToastProvider>
          </NavContext.Provider>
        </main>
      </div>
    </div>
  );
}

function UserMenu({ user, signOutAction }: { user: ShellUser; signOutAction: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  return (
    <div className="user-menu" ref={ref}>
      {open && (
        <form action={signOutAction} className="user-popover">
          <button type="submit" className="popover-item">
            <LogOut size={15} />
            Abmelden
          </button>
        </form>
      )}
      <button type="button" className="user-trigger" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <Avatar user={user} />
        <span className="user-text">
          <strong>{user.name}</strong>
          {user.email && <span>{user.email}</span>}
        </span>
        <ChevronsUpDown size={15} className="muted" />
      </button>
    </div>
  );
}

function Avatar({ user }: { user: ShellUser }) {
  if (user.image) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={user.image} alt="" className="avatar" referrerPolicy="no-referrer" />;
  }
  return <span className="avatar avatar-fallback">{user.name.slice(0, 1).toUpperCase()}</span>;
}
