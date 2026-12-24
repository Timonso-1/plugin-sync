"use client";

import type { ReactNode } from "react";
import type { FormState } from "@/app/actions";
import type { Confirm } from "./confirm-dialog";
import { SubmitButton } from "./submit-button";
import { useResultToast } from "./toast";

/** Button für eine einzelne Server Action. Das Ergebnis erscheint als Meldung. */
export function ActionButton({
  action,
  children,
  size = "sm",
  ...button
}: {
  action: (previous: FormState) => Promise<FormState>;
  children: ReactNode;
  variant?: "primary" | "secondary" | "ghost" | "menu";
  size?: "sm" | "md";
  pendingLabel?: string;
  confirm?: Confirm;
  /** Pflicht, wenn der Button nur ein Icon zeigt. */
  title?: string;
  danger?: boolean;
}) {
  const show = useResultToast();
  return (
    <form action={async () => show(await action(null))}>
      <SubmitButton size={size === "sm" ? "sm" : undefined} {...button}>
        {children}
      </SubmitButton>
    </form>
  );
}
