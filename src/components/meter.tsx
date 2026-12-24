import type { Tone } from "./ui";

/** Balken für eine Auslastung. Ohne Limit (max 0) steht nur der Wert da. */
export function Meter({ label, value, max, format }: { label: string; value: number; max: number; format: (value: number) => string }) {
  const share = max > 0 ? Math.min(value / max, 1) : null;
  const tone: Tone = share === null || share < 0.8 ? "success" : share < 0.95 ? "warning" : "danger";
  return (
    <div className="meter">
      <span className="meter-label">{label}</span>
      <span className="meter-value">
        <strong>{format(value)}</strong> <span className="muted">{max > 0 ? `von ${format(max)}` : "ohne Limit"}</span>
      </span>
      {share !== null && (
        <span
          className="meter-bar"
          role="meter"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(share * 100)}
        >
          <span className={`is-${tone}`} style={{ width: `${share * 100}%` }} />
        </span>
      )}
    </div>
  );
}
