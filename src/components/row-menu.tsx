"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { MoreVertical } from "./icons";

const GAP = 4;

/**
 * Menü mit den Aktionen einer Zeile. Es bleibt geschlossen im DOM und ist nur unsichtbar,
 * denn Dialoge seiner Einträge müssen offen bleiben, nachdem es sich geschlossen hat.
 */
export function RowMenu({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const close = () => menu.current?.hidePopover();
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  const place = () => {
    if (!trigger.current || !menu.current) return;
    const button = trigger.current.getBoundingClientRect();
    const { offsetWidth, offsetHeight, style } = menu.current;
    const below = button.bottom + GAP;
    const fits = below + offsetHeight <= window.innerHeight;
    style.top = `${fits ? below : Math.max(GAP, button.top - GAP - offsetHeight)}px`;
    style.left = `${Math.max(GAP, button.right - offsetWidth)}px`;
  };

  return (
    <>
      <button ref={trigger} type="button" className="icon-btn" aria-label={label} title={label} popoverTarget={id}>
        <MoreVertical size={16} />
      </button>
      <div
        ref={menu}
        id={id}
        popover="auto"
        className="menu"
        onBeforeToggle={(event) => {
          if (event.target === menu.current && event.newState === "open") place();
        }}
        onToggle={(event) => {
          if (event.target === menu.current) setOpen(event.newState === "open");
        }}
        onClick={() => menu.current?.hidePopover()}
      >
        {children}
      </div>
    </>
  );
}
