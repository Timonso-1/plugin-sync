import { CircleCheck, Puzzle, RefreshCw, TriangleAlert } from "@/components/icons";
import Link from "next/link";
import { checkUpdates } from "@/app/actions";
import { ActionButton } from "@/components/action-button";
import { AutoRefresh } from "@/components/auto-refresh";
import { DataTable } from "@/components/data-table";
import { RowMenu } from "@/components/row-menu";
import { SectionTabs } from "@/components/section-tabs";
import { StatCards } from "@/components/stat-cards";
import { Card, Empty, PageHeader } from "@/components/ui";
import { listAssignments, listPlugins, listServers } from "@/lib/db";
import { hasActiveJobs } from "@/lib/jobs";
import { visiblePlugins } from "@/lib/scope";
import { requireUser } from "@/lib/session";
import { formatRelative, parseDbDate } from "@/lib/util";
import { isOutdated, PluginStatus, SOURCES } from "./plugin-badges";
import { AddPluginDialog } from "./plugin-dialogs";
import { pluginMenu } from "./plugin-menu";

export const dynamic = "force-dynamic";
export const metadata = { title: "Plugins" };

export default async function PluginsPage() {
  const { ability } = await requireUser();
  const [allPlugins, allServers, allAssignments, active] = await Promise.all([
    listPlugins(),
    listServers(),
    listAssignments(),
    hasActiveJobs(),
  ]);
  const plugins = visiblePlugins(ability, allPlugins, allAssignments);
  const servers = ability.filter("view", allServers);
  const names = new Map(servers.map((server) => [server.id, server.name]));
  const assignmentsOf = (id: number) => allAssignments.filter((entry) => entry.plugin_id === id);
  const seenBy = (id: number) => assignmentsOf(id).filter((entry) => names.has(entry.server_id));
  const manage = ability.can("managePlugins");

  return (
    <div className="page">
      <AutoRefresh active={active} />
      <PageHeader
        title="Plugins"
        subtitle="Für diese Plugins sucht PluginSync selbst nach neuen Versionen und verteilt sie"
        aside={
          manage && (
            <>
              {plugins.length > 0 && (
                <ActionButton action={checkUpdates} variant="secondary" size="md">
                  <RefreshCw size={15} /> Auf Updates prüfen
                </ActionButton>
              )}
              <AddPluginDialog servers={ability.filter("deploy", allServers).map(({ id, name }) => ({ id, name }))} />
            </>
          )
        }
      />

      <SectionTabs />

      <StatCards
        cards={[
          { label: "Plugins", value: plugins.length, icon: <Puzzle size={18} />, tone: "accent" },
          {
            label: "Aktualisieren sich selbst",
            value: plugins.filter((plugin) => plugin.auto_update).length,
            icon: <CircleCheck size={18} />,
            tone: "success",
          },
          {
            label: "Updates offen",
            value: plugins.filter((plugin) => isOutdated(plugin, seenBy(plugin.id))).length,
            icon: <RefreshCw size={18} />,
            tone: "info",
          },
          {
            label: "Mit Fehler",
            value: plugins.filter((plugin) => plugin.last_error).length,
            icon: <TriangleAlert size={18} />,
            tone: plugins.some((plugin) => plugin.last_error) ? "danger" : "neutral",
          },
        ]}
      />

      <Card flush>
        <DataTable
          searchLabel="Plugin suchen"
          columns={[
            { key: "name", label: "Plugin", sortable: true },
            { key: "version", label: "Neueste Version", wide: true },
            { key: "servers", label: "Server", wide: true, sortable: true },
            { key: "status", label: "Status" },
            { key: "auto", label: "Installiert Updates", wide: true, sortable: true },
            { key: "checked", label: "Zuletzt geprüft", wide: true, sortable: true },
            { key: "menu", label: "", align: "end" },
          ]}
          rows={plugins.map((plugin) => {
            const assignments = assignmentsOf(plugin.id);
            const visible = seenBy(plugin.id);
            const name = plugin.name ?? plugin.ref;
            const menu = pluginMenu({ plugin, assignments, servers: allServers, ability });
            return {
              id: plugin.id,
              href: `/plugins/${plugin.id}`,
              text: `${name} ${plugin.ref} ${SOURCES[plugin.source]} ${visible.map((entry) => names.get(entry.server_id)).join(" ")}`,
              sort: {
                name,
                servers: visible.length,
                auto: plugin.auto_update,
                checked: plugin.last_checked ? parseDbDate(plugin.last_checked).getTime() : null,
              },
              cells: {
                name: (
                  <div className="cell-main">
                    <Link href={`/plugins/${plugin.id}`}>{name}</Link>
                    <span>
                      {SOURCES[plugin.source]} · <span className="mono">{plugin.ref}</span>
                    </span>
                  </div>
                ),
                version: <span className="mono">{plugin.latest_version ?? plugin.current_version ?? "unbekannt"}</span>,
                servers: visible.length === 0 ? <span className="faint">keine</span> : visible.length,
                status: <PluginStatus plugin={plugin} assignments={visible} />,
                auto: <span className={plugin.auto_update ? undefined : "muted"}>{plugin.auto_update ? "Automatisch" : "Von Hand"}</span>,
                checked: <span className="muted">{formatRelative(plugin.last_checked)}</span>,
                menu: menu && <RowMenu label={`Aktionen für ${name}`}>{menu}</RowMenu>,
              },
            };
          })}
          empty={
            <Empty icon={<Puzzle size={20} />} title="Noch keine Plugins">
              {manage ? "Füge oben rechts ein Plugin von Modrinth, Hangar oder GitHub hinzu. Eigene JARs kommen über Hochladen auf die Server." : "Für deine Server ist noch keins eingerichtet."}
            </Empty>
          }
        />
      </Card>
    </div>
  );
}
