import Link from "next/link";
import { Suspense } from "react";
import { ActivityChart } from "@/components/activity-chart";
import { CircleCheck, History, LoaderCircle } from "@/components/icons";
import { Alert, Card, Empty, StatusBadge } from "@/components/ui";
import type { DailyActivity, DeploymentRow } from "@/lib/db";
import { needsAttention, type PluginInfo } from "@/lib/plugin-health";
import type { ServerOverview } from "@/lib/server-overview";
import { formatRelative } from "@/lib/util";
import { PluginStateBadge } from "./plugin-state";
import Stats from "./stats";
import Usage from "./usage";

const SHOWN = 5;

export default function OverviewTab({
  serverId,
  overview,
  plugins,
  history,
  activity,
}: {
  serverId: number;
  overview: Promise<ServerOverview>;
  plugins: Promise<PluginInfo[] | string>;
  history: DeploymentRow[];
  activity: DailyActivity[];
}) {
  return (
    <>
      <Stats overview={overview} plugins={plugins} />
      <Suspense fallback={<Card title="Auslastung">Frage Pelican...</Card>}>
        <LoadedUsage serverId={serverId} overview={overview} />
      </Suspense>
      <ActivityChart data={activity} />
      <div className="grid-half">
        <Card title="Zu tun" flush>
          <Suspense
            fallback={
              <Empty icon={<LoaderCircle size={20} className="spin" />} title="Prüfe Plugins">
                Beim ersten Mal wird jede JAR einmal geladen.
              </Empty>
            }
          >
            <Attention serverId={serverId} plugins={plugins} />
          </Suspense>
        </Card>
        <Card title="Zuletzt passiert" flush>
          {history.length === 0 ? (
            <Empty icon={<History size={20} />} title="Noch nichts" />
          ) : (
            <ul className="list">
              {history.slice(0, SHOWN).map((entry) => (
                <li key={entry.id} className="list-row">
                  <div className="list-main">
                    <span className="list-title">{entry.plugin_name}</span>
                    <span className="list-sub">
                      {entry.version ?? "unbekannte Version"} · {formatRelative(entry.created_at)}
                    </span>
                  </div>
                  <StatusBadge status={entry.status} action={entry.action} />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}

async function LoadedUsage({ serverId, overview }: { serverId: number; overview: Promise<ServerOverview> }) {
  const { status, details } = await overview;
  if (!status) return <Alert tone="danger">Pelican liefert gerade keine Auslastung für diesen Server.</Alert>;
  return <Usage serverId={serverId} initial={status} limits={details?.limits ?? null} />;
}

async function Attention({ serverId, plugins }: { serverId: number; plugins: Promise<PluginInfo[] | string> }) {
  const loaded = await plugins;
  if (typeof loaded === "string") {
    return (
      <div className="card-pad">
        <Alert tone="danger">Plugin-Ordner nicht lesbar: {loaded}</Alert>
      </div>
    );
  }
  const open = loaded.filter(needsAttention);
  if (!open.length) {
    return (
      <Empty icon={<CircleCheck size={20} />} title="Alles in Ordnung">
        Keine Fehler und keine offenen Updates
      </Empty>
    );
  }
  return (
    <ul className="list">
      {open.slice(0, SHOWN).map((info) => (
        <li key={info.key} className="list-row">
          <div className="list-main">
            {info.watch ? (
              <Link href={`/plugins/${info.watch.plugin.id}`} className="list-title">
                {info.name}
              </Link>
            ) : (
              <span className="list-title">{info.name}</span>
            )}
            {info.version && <span className="list-sub">{info.version}</span>}
          </div>
          <PluginStateBadge info={info} />
        </li>
      ))}
      {open.length > SHOWN && (
        <li className="list-row">
          <Link href={`/servers/${serverId}?tab=plugins`} className="small muted">
            {open.length - SHOWN} weitere ansehen
          </Link>
        </li>
      )}
    </ul>
  );
}
