import { Server } from "@/components/icons";
import Link from "next/link";
import { NoAccess } from "@/components/no-access";
import { Card, Empty, PageHeader } from "@/components/ui";
import { listServers } from "@/lib/db";
import { requireUser } from "@/lib/session";
import DeployForm from "./deploy-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Deploy" };

export default async function DeployPage({ searchParams }: { searchParams: Promise<{ server?: string | string[] }> }) {
  const { ability } = await requireUser();
  const all = await listServers();
  const servers = ability.filter("deploy", all).map(({ id, name }) => ({ id, name }));
  if (all.length > 0 && servers.length === 0) return <NoAccess />;
  // Von der Seite eines Servers kommend ist nur dieser ausgewählt
  const wanted = Number((await searchParams).server);

  return (
    <div className="page">
      <PageHeader
        title="Plugins deployen"
        subtitle="JARs hochladen, alte Versionen werden anhand des Plugin-Namens erkannt und ersetzt."
      />
      {servers.length === 0 ? (
        <Card>
          <Empty icon={<Server size={20} />} title="Noch keine Server angelegt">
            <Link href="/servers">Server hinzufügen</Link>
          </Empty>
        </Card>
      ) : (
        <DeployForm key={wanted || "all"} servers={servers} only={servers.find((server) => server.id === wanted)?.id} />
      )}
    </div>
  );
}
