import { PackageCheck, RefreshCw, Undo2, Upload } from "@/components/icons";
import { redirect } from "next/navigation";
import { auth, signIn } from "@/auth";
import { DiscordIcon, GithubIcon } from "@/components/brand-icons";

export const metadata = { title: "Anmelden" };

const ERRORS: Record<string, string> = {
  AccessDenied: "Dieser Account ist nicht freigegeben. Trag ihn in ALLOWED_USERS ein.",
  Configuration: "Die Anmeldung ist falsch konfiguriert. Prüfe AUTH_SECRET und die OAuth-Zugangsdaten.",
};

const FEATURES = [
  { icon: Upload, title: "Deploy", text: "Eine JAR hochladen und auf mehrere Server verteilen." },
  { icon: RefreshCw, title: "Updates", text: "Neue Versionen von GitHub, Modrinth und Hangar, zuerst auf dem Testserver." },
  { icon: Undo2, title: "Rollback", text: "Startet ein Server nicht sauber, kommt die alte Version zurück." },
];

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if ((await auth())?.user) redirect("/");
  const { error } = await searchParams;

  return (
    <div className="login">
      <section className="login-intro">
        <div className="brand brand-lg">
          <span className="brand-mark">
            <PackageCheck size={20} />
          </span>
          <span className="brand-text">
            <strong>PluginSync</strong>
            <span>Deploy Panel</span>
          </span>
        </div>
        <h1>
          Plugins verteilen,
          <br />
          ohne Dateimanager.
        </h1>
        <dl className="login-features">
          {FEATURES.map(({ icon: Icon, title, text }) => (
            <div key={title}>
              <dt>
                <Icon size={16} />
                {title}
              </dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="login-card">
        <div className="login-card-head">
          <h2>Anmelden</h2>
          <p className="muted">Mit einem freigegebenen Account fortfahren</p>
        </div>

        {error && <div className="alert alert-danger">{ERRORS[error] ?? "Anmeldung fehlgeschlagen. Bitte erneut versuchen."}</div>}

        <form
          action={async () => {
            "use server";
            await signIn("github", { redirectTo: "/" });
          }}
        >
          <button type="submit" className="btn btn-oauth btn-github">
            <GithubIcon size={18} />
            Mit GitHub anmelden
          </button>
        </form>
        <form
          action={async () => {
            "use server";
            await signIn("discord", { redirectTo: "/" });
          }}
        >
          <button type="submit" className="btn btn-oauth btn-discord">
            <DiscordIcon size={18} />
            Mit Discord anmelden
          </button>
        </form>

        <p className="login-note">
          Zugriff nur für Accounts aus der Freigabeliste
        </p>
      </section>
    </div>
  );
}
