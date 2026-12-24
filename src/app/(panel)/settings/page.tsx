import { PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/session";
import { getModuleConfig } from "@/modules/config";
import { formatFiles, formatRepos } from "@/modules/pr-server/form";
import PrServerForm from "./pr-server-form";
import UpdaterForm from "./updater-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Einstellungen" };

export default async function SettingsPage() {
  await requireUser();
  const [pr, updater] = await Promise.all([getModuleConfig("pr-server"), getModuleConfig("server-updater")]);

  return (
    <>
      <PageHeader title="Einstellungen" subtitle="Module ein- und ausschalten. Schlüssel und Tokens stehen nur in der Umgebung." />
      <div className="stack page-body settings">
        <UpdaterForm config={updater} />
        <PrServerForm config={pr} repos={formatRepos(pr.repos)} files={formatFiles(pr.files)} />
      </div>
    </>
  );
}
