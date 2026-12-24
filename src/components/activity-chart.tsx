import type { DailyActivity } from "@/lib/db";
import { Card, Empty } from "./ui";

const short = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", timeZone: "UTC" });
const long = new Intl.DateTimeFormat("de-DE", { weekday: "long", day: "2-digit", month: "long", timeZone: "UTC" });
const label = (format: Intl.DateTimeFormat, day: string) => format.format(new Date(`${day}T00:00:00Z`));

export function ActivityChart({ data }: { data: DailyActivity[] }) {
  const highest = Math.max(...data.map((entry) => entry.success + entry.error));
  const height = (count: number) => `${(count / highest) * 100}%`;

  return (
    <Card
      title="Aktivität"
      subtitle={`Installiert, entfernt und zurückgesetzt in den letzten ${data.length} Tagen`}
      action={
        <ul className="legend">
          <li>
            <span className="swatch is-success" /> Erfolgreich
          </li>
          <li>
            <span className="swatch is-error" /> Fehler
          </li>
        </ul>
      }
    >
      {highest === 0 ? (
        <Empty title="In diesem Zeitraum ist nichts passiert" />
      ) : (
        <div className="chart">
          <span className="chart-max muted">{highest}</span>
          <div className="chart-plot" aria-hidden="true">
            {data.map((entry) => (
              <div key={entry.day} className="chart-day">
                {entry.error > 0 && <span className="is-error" style={{ height: height(entry.error) }} />}
                {entry.success > 0 && <span className="is-success" style={{ height: height(entry.success) }} />}
                <div className="chart-tip">
                  <strong>{label(long, entry.day)}</strong>
                  <span>{entry.success} erfolgreich</span>
                  <span>{entry.error} Fehler</span>
                </div>
              </div>
            ))}
          </div>
          <div className="chart-axis muted" aria-hidden="true">
            <span>{label(short, data[0].day)}</span>
            <span>{label(short, data[Math.floor(data.length / 2)].day)}</span>
            <span>Heute</span>
          </div>
          <table className="sr-only">
            <caption>Aktionen pro Tag</caption>
            <thead>
              <tr>
                <th scope="col">Tag</th>
                <th scope="col">Erfolgreich</th>
                <th scope="col">Fehler</th>
              </tr>
            </thead>
            <tbody>
              {data
                .filter((entry) => entry.success + entry.error > 0)
                .map((entry) => (
                  <tr key={entry.day}>
                    <th scope="row">{label(long, entry.day)}</th>
                    <td>{entry.success}</td>
                    <td>{entry.error}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
