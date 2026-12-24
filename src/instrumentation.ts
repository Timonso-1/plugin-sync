/** Läuft einmal beim Start des Panels. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { reportEnvProblems } = await import("./lib/env");
  reportEnvProblems("panel");
}
