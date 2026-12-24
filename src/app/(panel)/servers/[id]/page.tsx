import Link from "next/link";
import { notFound } from "next/navigation";
import { BackupTable } from "@/components/backup-table";
import { DataTable } from "@/components/data-table";
import { DeploymentTable } from "@/components/deployment-table";
import { History, Power, Puzzle, Undo2, Upload } from "@/components/icons";
import { RowMenu } from "@/components/row-menu";
import { ServerState } from "@/components/server-state";
import { StatCards } from "@/components/stat-cards";
import { Badge, Card, Empty, PageHeader } from "@/components/ui";
import { countDeployments, getServer, listAssignments, listBackups, listDeployments, listPlugins } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { RestartServer, serverMenu } from "../server-menu";

export const dynamic = "force-dynamic";
export const metadata = { title: "Server" };

export default async function ServerPage({ params }: { params: Promise<{ id: string }> }) {
  const { ability } = await requireUser();
  const id = Number((await params).id);
  // Ohne Recht dieselbe Antwort wie bei einem Server, den es nicht gibt
  const server = ability.canOn("view", id) ? await getServer(id) : null;
  if (!server || server.kind !== "managed") notFound();

  const filter = { scope: [server.id] };
  const [plugins, assignments, backups, history, total] = await Promise.all([
    listPlugins(),
    listAssignments(),
    listBackups(server.id),
    listDeployments(filter, 20),
    countDeployments(filter),
  ]);
  const installed = assignments
    .filter((entry) => entry.server_id === server.id)
    .flatMap((entry) => {
      const plugin = plugins.find((candidate) => candidate.id === entry.plugin_id);
      return plugin ? [{ plugin, entry }] : [];
    });
  const menu = serverMenu(server, ability);

  return (
    <div className="page">
      <PageHeader
        title={server.name}
        subtitle={
          <>
            <span className="mono">{server.pelican_id}</span> · {server.plugin_dir}
            {server.window_start && ` · Updates ${server.window_start} bis ${server.window_end}`}
            {Boolean(server.only_empty) && " · nur ohne Spieler"}
          </>
        }
        aside={
          <>
            {ability.canOn("deploy", server.id) && (
              <Link href={`/deploy?server=${server.id}`} className="btn btn-primary">
                <Upload size={15} /> Deployen
              </Link>
            )}
            <RestartServer server={server} ability={ability} variant="secondary" />
            {menu && <RowMenu label={`Aktionen für ${server.name}`}>{menu}</RowMenu>}
          </>
        }
      />

      <StatCards
        cards={[
          { label: "Status", value: <ServerState pelicanId={server.pelican_id} />, icon: <Power size={18} />, tone: "accent" },
          { label: "Überwachte Plugins", value: installed.length, icon: <Puzzle size={18} />, tone: "info" },
          { label: "Backups", value: backups.length, icon: <Undo2 size={18} />, tone: "warning" },
          { label: "Aktionen insgesamt", value: total, icon: <History size={18} /> },
        ]}
      />

      <div className="grid-main">
        <div className="stack">
          <Card
            title="Überwachte Plugins"
            subtitle="Alles, was sonst noch installiert ist, steht im Bestand"
            action={
              <Link href="/installed" className="btn btn-ghost btn-sm">
                Zum Bestand
              </Link>
            }
            flush
          >
            <DataTable
              searchLabel={installed.length > 5 ? "Plugin suchen" : undefined}
              columns={[
                { key: "name", label: "Plugin", sortable: true },
                { key: "version", label: "Installiert" },
                { key: "state", label: "Stand" },
              ]}
              rows={installed.map(({ plugin, entry }) => {
                const name = plugin.name ?? plugin.ref;
                const current = entry.installed_version !== null && entry.installed_version === plugin.latest_version;
                return {
                  id: plugin.id,
                  href: `/plugins/${plugin.id}`,
                  text: `${name} ${plugin.ref}`,
                  sort: { name },
                  cells: {
                    name: <Link href={`/plugins/${plugin.id}`}>{name}</Link>,
                    version: <span className="mono">{entry.installed_version ?? "noch nicht verteilt"}</span>,
                    state: current ? (
                      <Badge tone="success">Aktuell</Badge>
                    ) : plugin.latest_version ? (
                      <Badge tone="info">{`${plugin.latest_version} verfügbar`}</Badge>
                    ) : (
                      <Badge>Noch nicht geprüft</Badge>
                    ),
                  },
                };
              })}
              empty={<Empty icon={<Puzzle size={20} />} title="Keine überwachten Plugins" />}
            />
          </Card>
          <Card title="Verlauf" subtitle="Die letzten 20 Aktionen" flush>
            <DeploymentTable entries={history} hide="server" />
          </Card>
        </div>

        <Card title="Backups" subtitle="Ersetzte Versionen, die noch auf dem Server liegen" flush>
          <BackupTable backups={backups} servers={[server]} ability={ability} />
        </Card>
      </div>
    </div>
  );
}
