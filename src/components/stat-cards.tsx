import type { ReactNode } from "react";
import type { Tone } from "./ui";

export interface StatCard {
  label: string;
  value: ReactNode;
  icon: ReactNode;
  tone?: Tone | "accent";
  hint?: string;
}

/** Kennzahlen am Seitenanfang. */
export function StatCards({ cards }: { cards: StatCard[] }) {
  return (
    <ul className="stat-cards" data-count={cards.length}>
      {cards.map((card) => (
        <li key={card.label} className="stat-card">
          <StatContent {...card} />
        </li>
      ))}
    </ul>
  );
}

export function StatContent({ label, value, icon, tone = "neutral", hint }: StatCard) {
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
