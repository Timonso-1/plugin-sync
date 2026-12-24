import { BackupTable } from "@/components/backup-table";
import { SectionTabs } from "@/components/section-tabs";
import { Card, PageHeader } from "@/components/ui";
import { listBackups, listServers } from "@/lib/db";
import { requireUser } from "@/lib/session";

export const dynamic = "force-dynamic";
export const metadata = { title: "Alte Versionen" };

export default async function BackupsPage() {
  const { ability } = await requireUser();
  const [allServers, allBackups] = await Promise.all([listServers(), listBackups()]);
  const servers = ability.filter("view", allServers);
  const backups = allBackups.filter((backup) => ability.canOn("view", backup.server_id));

  return (
    <div className="page">
      <PageHeader title="Verlauf" subtitle="Macht ein Update Ärger, holst du hier die vorherige Version zurück" />
      <SectionTabs />
      <Card flush>
        <BackupTable backups={backups} servers={servers} ability={ability} showServer />
      </Card>
    </div>
  );
}
