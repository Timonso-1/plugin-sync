"use client";

import Form from "next/form";
import type { ReactNode } from "react";

/** Filter in der Adresse. Eine Auswahl gilt sofort, Text erst mit Enter oder Klick auf Suchen. */
export function FilterForm({ action, children }: { action: string; children: ReactNode }) {
  return (
    <Form
      className="toolbar filter"
      action={action}
      onChange={(event) => {
        if ((event.target as Element).tagName === "SELECT") event.currentTarget.requestSubmit();
      }}
    >
      {children}
      <button type="submit" className="btn btn-secondary">
        Suchen
      </button>
    </Form>
  );
}
