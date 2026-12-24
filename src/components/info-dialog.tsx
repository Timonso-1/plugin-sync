"use client";

import { useState, type ReactNode } from "react";
import { Dialog } from "./dialog";

/** Button, der längeren Inhalt zum Lesen öffnet. */
export function InfoDialog({
  trigger,
  title,
  children,
}: {
  trigger: ReactNode;
  title: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn btn-ghost btn-sm" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {trigger}
      </button>
      {open && (
        <Dialog title={title} size="lg" onClose={() => setOpen(false)}>
          <div className="dialog-body">{children}</div>
        </Dialog>
      )}
    </>
  );
}
