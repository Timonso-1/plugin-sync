import { axisTicks } from "@/lib/chart";
import type { DailyActivity } from "@/lib/db";
import { ChartColumn } from "./icons";
import { Card } from "./ui";

const short = new Intl.DateTimeFormat("de-DE", { day: "numeric", month: "short", timeZone: "UTC" });
const long = new Intl.DateTimeFormat("de-DE", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const label = (format: Intl.DateTimeFormat, day: string) => format.format(new Date(`${day}T00:00:00Z`));

/** Aktionen pro Tag. Achse und Datum stehen auch dann da, wenn an einem Tag nichts passiert ist. */
export function ActivityChart({ data }: { data: DailyActivity[] }) {
  const ticks = axisTicks(Math.max(...data.map((entry) => Math.max(entry.success, entry.error))));
  const top = ticks[ticks.length - 1];
  const share = (count: number) => `${(count / top) * 100}%`;

  return (
    <Card
      title="Aktivität"
      icon={<ChartColumn size={18} />}
      subtitle={`Erfolgreiche und fehlgeschlagene Aktionen pro Tag, letzte ${data.length} Tage`}
    >
      <div className="chart">
        <div className="chart-plot" aria-hidden="true">
          {ticks.map((tick) => (
            <span key={tick} className="chart-line" style={{ bottom: share(tick) }}>
              {tick}
            </span>
          ))}
          <div className="chart-days">
            {data.map((entry, index) => (
              // Vom heutigen Tag aus gezählt, damit der immer beschriftet ist
              <div key={entry.day} className="chart-day" data-from-end={(data.length - 1 - index) % 6}>
                <span className="is-success" style={{ height: share(entry.success) }} />
                <span className="is-error" style={{ height: share(entry.error) }} />
                <span className="chart-date">{label(short, entry.day)}</span>
                <div className="chart-tip">
                  <strong>{label(long, entry.day)}</strong>
                  <span>{entry.success} erfolgreich</span>
                  <span>{entry.error} Fehler</span>
                </div>
              </div>
            ))}
          </div>
        </div>
        <ul className="legend">
          <li>
            <span className="swatch is-success" /> Erfolgreich
          </li>
          <li>
            <span className="swatch is-error" /> Fehler
          </li>
        </ul>
        {/* Der Rahmen ist nötig: Eine Tabelle lässt sich selbst nicht kleiner machen als ihr Inhalt */}
        <div className="sr-only">
          <table>
            <caption>Aktionen pro Tag</caption>
            <thead>
              <tr>
                <th scope="col">Tag</th>
                <th scope="col">Erfolgreich</th>
                <th scope="col">Fehler</th>
              </tr>
            </thead>
            <tbody>
              {data.map((entry) => (
                <tr key={entry.day}>
                  <th scope="row">{label(long, entry.day)}</th>
                  <td>{entry.success}</td>
                  <td>{entry.error}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Card>
  );
}
