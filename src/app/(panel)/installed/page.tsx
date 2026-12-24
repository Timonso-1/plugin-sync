import { Boxes, LoaderCircle } from "@/components/icons";
import Link from "next/link";
import { Suspense } from "react";
import { Alert, Badge, Card, Empty, PageHeader, type Tone } from "@/components/ui";
import { listPlugins, listServers, type ServerRow } from "@/lib/db";
import { findSuggestions } from "@/lib/detect";
import { readInstalled, type InstalledJar } from "@/lib/inventory";
import { buildMatrix, type MatrixRow } from "@/lib/matrix";
import { requireUser } from "@/lib/session";
import { errorMessage } from "@/lib/util";
import RemoveForm from "./remove-form";
import Suggestions from "./suggestions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Bestand" };

const STATE: Record<MatrixRow["state"], { tone: Tone; label: string }> = {
  same: { tone: "success", label: "Gleich" },
  different: { tone: "warning", label: "Abweichend" },
  partial: { tone: "neutral", label: "Nicht überall" },
  duplicate: { tone: "danger", label: "Doppelt" },
};

export default async function InstalledPage() {
  await requireUser();
  const servers = await listServers();

  return (
    <>
      <PageHeader title="Bestand" subtitle="Welche Plugins in welcher Version auf den Servern liegen" />
      {servers.length === 0 ? (
        <Card>
          <Empty icon={<Boxes size={20} />} title="Noch keine Server angelegt">
            <Link href="/servers">Server hinzufügen</Link>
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
          <Matrix servers={servers} />
        </Suspense>
      )}
    </>
  );
}

async function Matrix({ servers }: { servers: ServerRow[] }) {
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
    suggestions = await findSuggestions(
      readable.map(({ id, jars }) => ({ server: { id }, jars })),
      await listPlugins(),
    );
  } catch (error) {
    detectError = errorMessage(error);
  }

  return (
    <div className="stack page-body">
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
      <Card title="Installierte Plugins" subtitle={`${rows.length} Plugins auf ${readable.length} Servern`} flush>
        {rows.length === 0 ? (
          <Empty icon={<Boxes size={20} />} title="Keine Plugins gefunden" />
        ) : (
          <div className="table-wrap">
            <table className="matrix">
              <thead>
                <tr>
                  <th scope="col">Plugin</th>
                  {readable.map((server) => (
                    <th key={server.id} scope="col">
                      {server.name}
                    </th>
                  ))}
                  <th scope="col">Stand</th>
                  <th scope="col">
                    <span className="sr-only">Aktionen</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.name}>
                    <th scope="row">{row.name}</th>
                    {readable.map((server) => (
                      <td key={server.id} className="mono">
                        {row.versions.get(server.id)?.join(", ") ?? <span className="faint">fehlt</span>}
                      </td>
                    ))}
                    <td>
                      <Badge tone={STATE[row.state].tone}>{STATE[row.state].label}</Badge>
                    </td>
                    <td>
                      <RemoveForm
                        plugin={row.name}
                        servers={readable
                          .filter((server) => row.versions.has(server.id))
                          .map(({ id, name }) => ({ id, name }))}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
