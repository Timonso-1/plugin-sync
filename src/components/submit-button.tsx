"use client";

import { useRef, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { ConfirmDialog, type Confirm } from "./confirm-dialog";
import { LoaderCircle } from "./icons";

export function SubmitButton({
  children,
  pendingLabel,
  variant = "primary",
  size,
  confirm,
  title,
  danger,
  busy = false,
}: {
  children: ReactNode;
  pendingLabel?: ReactNode;
  variant?: "primary" | "secondary" | "ghost" | "danger" | "menu";
  size?: "sm";
  /** Fragt vor dem Absenden in einem Dialog nach. */
  confirm?: Confirm;
  title?: string;
  /** Hebt einen Menüeintrag rot hervor. */
  danger?: boolean;
  /** Für Formulare mit onSubmit, von denen useFormStatus nichts mitbekommt. */
  busy?: boolean;
}) {
  const status = useFormStatus();
  const pending = status.pending || busy;
  const [asking, setAsking] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);

  return (
    <>
      <button
        ref={ref}
        type={confirm ? "button" : "submit"}
        title={title}
        aria-label={title}
        aria-haspopup={confirm ? "dialog" : undefined}
        disabled={pending}
        className={`btn btn-${variant}${size ? ` btn-${size}` : ""}${danger ? " is-danger" : ""}`}
        onClick={confirm ? () => ref.current?.form?.reportValidity() && setAsking(true) : undefined}
      >
        {pending && <LoaderCircle size={14} className="spin" />}
        {pending && pendingLabel ? pendingLabel : children}
      </button>
      {asking && confirm && (
        <ConfirmDialog
          {...confirm}
          onClose={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            ref.current?.form?.requestSubmit();
          }}
        />
      )}
    </>
  );
}
