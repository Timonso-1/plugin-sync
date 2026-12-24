import type { ReactNode } from "react";

export function PageHeader({ title, subtitle, aside }: { title: ReactNode; subtitle?: ReactNode; aside?: ReactNode }) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
      </div>
      {aside && <div className="page-header-aside">{aside}</div>}
    </div>
  );
}

export function Card({
  title,
  icon,
  subtitle,
  action,
  children,
  flush,
}: {
  title?: ReactNode;
  icon?: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  flush?: boolean;
}) {
  return (
    <section className="card">
      {title && (
        <header className="card-header">
          {icon && <span className="card-icon">{icon}</span>}
          <div className="card-heading">
            <h2>{title}</h2>
            {subtitle && <p className="muted">{subtitle}</p>}
          </div>
          {action}
        </header>
      )}
      <div className={flush ? "card-body flush" : "card-body"}>{children}</div>
    </section>
  );
}

export type Tone = "neutral" | "success" | "warning" | "danger" | "info";

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

const STATUS: Record<string, { tone: Tone; label: string }> = {
  success: { tone: "success", label: "Installiert" },
  skipped: { tone: "warning", label: "Übersprungen" },
  error: { tone: "danger", label: "Fehler" },
};

const DONE: Record<string, string> = { rollback: "Zurückgesetzt", remove: "Entfernt" };

export function StatusBadge({ status, action }: { status: string; action?: string }) {
  const known = STATUS[status] ?? { tone: "neutral" as Tone, label: status };
  const entry = status === "success" && action && DONE[action] ? { tone: "info" as Tone, label: DONE[action] } : known;
  return <Badge tone={entry.tone}>{entry.label}</Badge>;
}

export function Empty({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      {icon && <div className="empty-icon">{icon}</div>}
      <p className="empty-title">{title}</p>
      {children && <div className="muted">{children}</div>}
    </div>
  );
}

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: Tone }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className={tone ? `stat-value text-${tone}` : "stat-value"}>{value}</span>
      {hint && <span className="stat-hint">{hint}</span>}
    </div>
  );
}

export function Alert({ tone, children }: { tone: "danger" | "success" | "info"; children: ReactNode }) {
  return <div className={`alert alert-${tone}`}>{children}</div>;
}
