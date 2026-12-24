import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { Server } from "@/components/icons";
import { Meter } from "@/components/meter";
import { RowMenu } from "@/components/row-menu";
import { Badge } from "@/components/ui";
import type { ServerRow } from "@/lib/db";
import type { ServerOverview } from "@/lib/server-overview";
import { formatBytes, formatPercent, MB } from "@/lib/util";
import { describeState } from "./state";

export function ServerCard({
  server,
  overview,
  plugins,
  updates,
  menu,
}: {
  server: ServerRow;
  overview: Promise<ServerOverview>;
  /** Überwachte Plugins und wie viele davon eine neuere Version haben. */
  plugins: number;
  updates: number;
  menu: ReactNode;
}) {
  return (
    <article className="server-card">
      <header>
        <Suspense fallback={<span className="stat-icon"><Server size={18} /></span>}>
          <StateIcon overview={overview} />
        </Suspense>
        <div className="server-name">
          {/* Der Link füllt die ganze Karte, Menü und Dialoge liegen darüber */}
          <Link href={`/servers/${server.id}`}>{server.name}</Link>
          <Suspense fallback={<span className="muted">Frage Pelican...</span>}>
            <Line overview={overview} />
          </Suspense>
        </div>
        {menu && (
          <div className="server-menu">
            <RowMenu label={`Aktionen für ${server.name}`}>{menu}</RowMenu>
          </div>
        )}
      </header>

      <Suspense fallback={<div className="server-usage" />}>
        <Load overview={overview} />
      </Suspense>

      <footer>
        <span className="muted">{plugins === 1 ? "1 Plugin wird geprüft" : `${plugins} Plugins werden geprüft`}</span>
        <span className="badges">
          {Boolean(server.canary) && <Badge>Testserver</Badge>}
          {updates > 0 ? (
            <Badge tone="info">{updates === 1 ? "1 Update" : `${updates} Updates`}</Badge>
          ) : (
            plugins > 0 && <Badge tone="success">Aktuell</Badge>
          )}
        </span>
      </footer>
    </article>
  );
}

async function StateIcon({ overview }: { overview: Promise<ServerOverview> }) {
  return (
    <span className={`stat-icon tone-${describeState((await overview).status).tone}`}>
      <Server size={18} />
    </span>
  );
}

async function Line({ overview }: { overview: Promise<ServerOverview> }) {
  const { status, software, ping } = await overview;
  const parts = [
    describeState(status).label,
    software?.label,
    ping && `${ping.online}${ping.max === null ? "" : ` / ${ping.max}`} Spieler`,
  ];
  return <span className="muted">{parts.filter(Boolean).join(" · ")}</span>;
}

async function Load({ overview }: { overview: Promise<ServerOverview> }) {
  const { status, details } = await overview;
  if (!status || status.state === "offline") {
    return <p className="server-usage is-empty faint">{status ? "Der Server ist ausgeschaltet" : "Keine Angaben von Pelican"}</p>;
  }
  return (
    <div className="server-usage">
      <Meter label="CPU" value={status.cpuPercent} max={details?.limits.cpuPercent ?? 0} format={formatPercent} />
      <Meter label="RAM" value={status.memoryBytes} max={(details?.limits.memoryMb ?? 0) * MB} format={formatBytes} />
    </div>
  );
}
