import { ping } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Für Healthchecks von Docker, Coolify oder Uptime Kuma. Ohne Anmeldung, daher ohne Details. */
export async function GET() {
  try {
    await ping();
    return Response.json({ status: "ok" });
  } catch (error) {
    console.error("[health]", error);
    return Response.json({ status: "error" }, { status: 503 });
  }
}
