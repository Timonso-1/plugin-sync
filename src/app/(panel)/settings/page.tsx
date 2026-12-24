import { NoAccess } from "@/components/no-access";
import { Alert, PageHeader } from "@/components/ui";
import { envProblems } from "@/lib/env";
import { requireUser } from "@/lib/session";
import { getModuleConfig } from "@/modules/config";
import { formatFiles, formatRepos } from "@/modules/pr-server/form";
import PrServerForm from "./pr-server-form";
import UpdaterForm from "./updater-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Einstellungen" };

export default async function SettingsPage() {
  const { ability } = await requireUser();
  if (!ability.can("manageSettings")) return <NoAccess />;
  const [pr, updater] = await Promise.all([getModuleConfig("pr-server"), getModuleConfig("server-updater")]);
  const problems = envProblems();

  return (
    <div className="page">
      <PageHeader title="Einstellungen" subtitle="Zusatzfunktionen ein- und ausschalten. Schlüssel und Tokens stehen in der .env oder in Coolify, nicht hier." />
      <div className="stack settings">
        {problems.length > 0 && (
          <Alert tone="danger">
            <strong>In der .env oder in Coolify stimmt etwas nicht</strong>
            <ul className="alert-list">
              {problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          </Alert>
        )}
        <UpdaterForm config={updater} />
        <PrServerForm config={pr} repos={formatRepos(pr.repos)} files={formatFiles(pr.files)} />
      </div>
    </div>
  );
}
