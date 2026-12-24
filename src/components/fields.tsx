"use client";

import type { InputHTMLAttributes, ReactNode } from "react";

/** Kleine Formularbausteine, die mehrere Seiten nutzen. */
export function Toggle({
  name,
  checked,
  onChange,
  children,
}: {
  name: string;
  checked: boolean | number;
  onChange?: (checked: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="switch-row">
      <input
        type="checkbox"
        name={name}
        defaultChecked={Boolean(checked)}
        className="switch"
        onChange={onChange && ((event) => onChange(event.target.checked))}
      />
      <span>{children}</span>
    </label>
  );
}

export function Field({
  label,
  hint,
  ...input
}: { label: string; hint?: ReactNode } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="field">
      <span>{label}</span>
      <input autoComplete="off" {...input} />
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function ServerChips({ servers, checked }: { servers: { id: number; name: string }[]; checked: (id: number) => boolean }) {
  return (
    <div className="chip-form">
      {servers.map((server) => (
        <label key={server.id} className="chip">
          <input type="checkbox" name="servers" value={server.id} defaultChecked={checked(server.id)} />
          <span>{server.name}</span>
        </label>
      ))}
    </div>
  );
}
