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
}: {
  children: ReactNode;
  pendingLabel?: ReactNode;
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm";
  /** Fragt vor dem Absenden in einem Dialog nach. */
  confirm?: Confirm;
  title?: string;
}) {
  const { pending } = useFormStatus();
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
        className={`btn btn-${variant}${size ? ` btn-${size}` : ""}`}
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
