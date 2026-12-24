import { Suspense } from "react";
import { Cpu, Power, Puzzle, Users } from "@/components/icons";
import { StatCards } from "@/components/stat-cards";
import type { PluginInfo } from "@/lib/plugin-health";
import type { ServerOverview } from "@/lib/server-overview";
import { describeState } from "../state";

type Plugins = PluginInfo[] | string;

/** Erst Platzhalter, dann die Angaben von Pelican, zuletzt die Zahl der Plugins. Der Plugin-Ordner dauert am längsten. */
export default function Stats({ overview, plugins }: { overview: Promise<ServerOverview>; plugins: Promise<Plugins> }) {
  return (
    <Suspense fallback={<Cards />}>
      <WithOverview overview={overview} plugins={plugins} />
    </Suspense>
  );
}

async function WithOverview({ overview, plugins }: { overview: Promise<ServerOverview>; plugins: Promise<Plugins> }) {
  const loaded = await overview;
  return (
    <Suspense fallback={<Cards overview={loaded} />}>
      <WithPlugins overview={loaded} plugins={plugins} />
    </Suspense>
  );
}

async function WithPlugins({ overview, plugins }: { overview: ServerOverview; plugins: Promise<Plugins> }) {
  return <Cards overview={overview} plugins={await plugins} />;
}

function Cards({ overview, plugins }: { overview?: ServerOverview; plugins?: Plugins }) {
  const pending = "...";
  const state = overview && describeState(overview.status);
  const software = overview?.software;
  return (
    <StatCards
      cards={[
        { label: "Status", value: state?.label ?? pending, icon: <Power size={18} />, tone: state?.tone },
        {
          label: software?.build ? `Version · Build ${software.build}` : "Version",
          value: overview ? (software?.label ?? "Unbekannt") : pending,
          icon: <Cpu size={18} />,
          tone: "accent",
        },
        { label: "Spieler online", value: overview ? players(overview) : pending, icon: <Users size={18} />, tone: "info" },
        {
          label: "Installierte Plugins",
          value: plugins === undefined ? pending : typeof plugins === "string" ? "Unbekannt" : plugins.filter((info) => info.file).length,
          icon: <Puzzle size={18} />,
          tone: "warning",
        },
      ]}
    />
  );
}

function players({ ping, status }: ServerOverview): string {
  if (ping) return ping.max === null ? String(ping.online) : `${ping.online} / ${ping.max}`;
  return status?.state === "offline" ? "0" : "Unbekannt";
}
