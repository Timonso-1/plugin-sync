import { Boxes, LoaderCircle } from "@/components/icons";
import Link from "next/link";
import { Suspense } from "react";
import { DataTable } from "@/components/data-table";
import { SectionTabs } from "@/components/section-tabs";
import { Alert, Badge, Card, Empty, PageHeader, type Tone } from "@/components/ui";
import type { Ability } from "@/lib/permissions";
import { listPlugins, listServers, type ServerRow } from "@/lib/db";
import { findSuggestions } from "@/lib/detect";
import { readInstalled, type InstalledJar } from "@/lib/inventory";
import { buildMatrix, type MatrixRow } from "@/lib/matrix";
import { requireUser } from "@/lib/session";
import { errorMessage } from "@/lib/util";
import RemoveForm from "./remove-form";
import Suggestions from "./suggestions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Auf den Servern" };

const STATE: Record<MatrixRow["state"], { tone: Tone; label: string }> = {
  same: { tone: "success", label: "Überall gleich" },
  different: { tone: "warning", label: "Verschiedene Versionen" },
  partial: { tone: "neutral", label: "Nicht überall" },
  duplicate: { tone: "danger", label: "Doppelt vorhanden" },
};

export default async function InstalledPage() {
  const { ability } = await requireUser();
  const servers = ability.filter("view", await listServers());

  return (
    <div className="page">
      <PageHeader title="Plugins" subtitle="Alles, was gerade in den Plugin-Ordnern liegt, Server für Server verglichen" />
      <SectionTabs />
      {servers.length === 0 ? (
        <Card>
          <Empty icon={<Boxes size={20} />} title="Keine Server">
            <Link href="/servers">Zu den Servern</Link>
          </Empty>
        </Card>
      ) : (
        <Suspense
          fallback={
            <Card>
              <Empty icon={<LoaderCircle size={20} className="spin" />} title="Lese Plugin-Ordner">
                Beim ersten Mal wird jede JAR einmal geladen, danach nur noch geänderte.
              </Empty>
            </Card>
          }
        >
          <Matrix servers={servers} ability={ability} />
        </Suspense>
      )}
    </div>
  );
}

async function Matrix({ servers, ability }: { servers: ServerRow[]; ability: Ability }) {
  const results = await Promise.all(
    servers.map(async (server): Promise<{ server: ServerRow; jars?: InstalledJar[]; error?: string }> => {
      try {
        return { server, jars: await readInstalled(server) };
      } catch (error) {
        return { server, error: errorMessage(error) };
      }
    }),
  );
  const readable = results.flatMap(({ server, jars }) => (jars ? [{ id: server.id, name: server.name, jars }] : []));
  const rows = buildMatrix(readable);

  let suggestions: Awaited<ReturnType<typeof findSuggestions>> = [];
  let detectError: string | null = null;
  try {
    if (ability.can("managePlugins")) {
      suggestions = await findSuggestions(
        ability.filter("deploy", readable).map(({ id, jars }) => ({ server: { id }, jars })),
        await listPlugins(),
      );
    }
  } catch (error) {
    detectError = errorMessage(error);
  }

  return (
    <div className="stack">
      {results.map(({ server, error }) =>
        error ? (
          <Alert key={server.id} tone="danger">
            {server.name}: {error}
          </Alert>
        ) : null,
      )}
      {detectError && <Alert tone="info">Abgleich mit Modrinth nicht möglich: {detectError}</Alert>}
      {suggestions.length > 0 && (
        <Suggestions
          items={suggestions.map((entry) => ({
            key: `${entry.projectId}:${entry.loader}`,
            title: entry.title,
            slug: entry.slug,
            loader: entry.loader,
            servers: entry.installed.map(
              ({ serverId, version }) => `${readable.find((server) => server.id === serverId)?.name} ${version}`,
            ),
          }))}
        />
      )}
      <Card flush>
        <DataTable
          searchLabel="Plugin suchen"
          toolbar={<span className="muted small">{`${rows.length} Plugins auf ${readable.length} Servern`}</span>}
          columns={[
            { key: "name", label: "Plugin", sortable: true },
            ...readable.map((server) => ({ key: `server-${server.id}`, label: server.name })),
            { key: "state", label: "Vergleich", sortable: true },
            { key: "actions", label: "", align: "end" as const },
          ]}
          rows={rows.map((row) => {
            const removable = ability.filter("remove", readable).filter((server) => row.versions.has(server.id));
            return {
              id: row.name,
              text: row.name,
              sort: { name: row.name, state: STATE[row.state].label },
              cells: {
                name: <strong>{row.name}</strong>,
                ...Object.fromEntries(
                  readable.map((server) => [
                    `server-${server.id}`,
                    <span key={server.id} className="mono">
                      {row.versions.get(server.id)?.join(", ") ?? <span className="faint">fehlt</span>}
                    </span>,
                  ]),
                ),
                state: <Badge tone={STATE[row.state].tone}>{STATE[row.state].label}</Badge>,
                actions: removable.length > 0 && (
                  <RemoveForm plugin={row.name} servers={removable.map(({ id, name }) => ({ id, name }))} />
                ),
              },
            };
          })}
          empty={<Empty icon={<Boxes size={20} />} title="Keine Plugins gefunden" />}
        />
      </Card>
    </div>
  );
}
