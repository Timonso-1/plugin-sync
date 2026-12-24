import Link from "next/link";
import type { ReactNode } from "react";
import type { Tone } from "./ui";

export interface StatCard {
  label: string;
  value: ReactNode;
  icon: ReactNode;
  tone?: Tone | "accent";
  hint?: string;
  /** Macht die Karte zum Link auf die passende Seite. */
  href?: string;
}

/** Kennzahlen am Seitenanfang. */
export function StatCards({ cards }: { cards: StatCard[] }) {
  return (
    <ul className="stat-cards">
      {cards.map((card) => (
        <li key={card.label}>
          {card.href ? (
            <Link href={card.href} className="stat-card">
              <StatContent {...card} />
            </Link>
          ) : (
            <div className="stat-card">
              <StatContent {...card} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

function StatContent({ label, value, icon, tone = "neutral", hint }: StatCard) {
  return (
    <>
      <span className={`stat-icon tone-${tone}`}>{icon}</span>
      <span className="stat-text">
        <strong className={typeof value === "string" && value.length > 8 ? "is-long" : undefined}>{value}</strong>
        <span>
          {label}
          {hint && ` · ${hint}`}
        </span>
      </span>
    </>
  );
}
