import type { ReactNode } from "react";
import { Card } from "@/components/ui";
import type { ServerRow } from "@/lib/db";
import { javaVersion, type ServerOverview } from "@/lib/server-overview";

export default async function DetailsTab({ server, overview }: { server: ServerRow; overview: Promise<ServerOverview> }) {
  const { details, ping, software, status } = await overview;
  return (
    <div className="grid-half">
      <Card title="Server">
        <Facts
          rows={[
            ["Software", software && `${software.label}${software.build ? `, Build ${software.build}` : ""}`],
            ["Java", javaVersion(details?.dockerImage ?? null)],
            ["Adresse", details?.address && <Mono>{`${details.address.host}:${details.address.port}`}</Mono>],
            ["Node", details?.node],
            ["Pelican-ID", <Mono key="id">{server.pelican_id}</Mono>],
            ["Plugin-Ordner", <Mono key="dir">{server.plugin_dir}</Mono>],
            [
              "Spieler",
              ping?.names.length
                ? ping.names.join(", ")
                : status?.state === "running" && !ping && "Abfrage klappt nicht. Unter Bearbeiten lässt sich eine andere Adresse eintragen.",
            ],
          ]}
        />
      </Card>
      <Card title="Update-Regeln">
        <Facts
          rows={[
            ["Reihenfolge", server.canary ? "Testserver, bekommt Updates zuerst" : "Nach dem Testserver, falls es einen gibt"],
            ["Zeitraum", server.window_start ? `${server.window_start} bis ${server.window_end} Uhr` : "Jederzeit"],
            ["Spieler online", server.only_empty ? "Update wartet, bis niemand da ist" : "Update läuft trotzdem"],
            ["Neustart", server.auto_restart ? "Automatisch nach dem Update" : "Nur von Hand"],
            ["Startprüfung", server.start_check ? "An, setzt bei Fehlern zurück" : "Aus"],
          ]}
        />
      </Card>
    </div>
  );
}

const Mono = ({ children }: { children: ReactNode }) => <span className="mono">{children}</span>;

function Facts({ rows }: { rows: [label: string, value: ReactNode][] }) {
  return (
    <dl className="facts">
      {rows
        .filter(([, value]) => value)
        .map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
    </dl>
  );
}
