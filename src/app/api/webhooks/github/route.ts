import { listPlugins } from "@/lib/db";
import { readLimited } from "@/lib/request";
import { enqueueUpdateCheck } from "@/lib/updater";
import { verifyGithubSignature } from "@/lib/webhook";
import { handlePrEvent } from "@/modules/pr-server/webhook";

export const dynamic = "force-dynamic";

/** Release- und PR-Ereignisse sind weit kleiner. Ohne Grenze könnte jeder den Speicher füllen. */
const MAX_BODY_BYTES = 5 * 1024 * 1024;

interface ReleaseEvent {
  action?: string;
  repository?: { full_name?: string };
}

/** Neue Releases starten sofort einen Update-Check, Ereignisse zu Pull Requests gehen an das Modul PR-Testserver. */
export async function POST(request: Request) {
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  if (!secret) return Response.json({ error: "Webhook ist nicht eingerichtet" }, { status: 404 });

  const body = await readLimited(request, MAX_BODY_BYTES);
  if (body === null) return Response.json({ error: "Anfrage zu groß" }, { status: 413 });
  if (!verifyGithubSignature(body, request.headers.get("x-hub-signature-256"), secret)) {
    return Response.json({ error: "Ungültige Signatur" }, { status: 401 });
  }
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return Response.json({ error: "Kein JSON. Content type im Webhook auf application/json stellen." }, { status: 400 });
  }

  // GitHub bricht nach 10 Sekunden ab, die eigentliche Arbeit übernimmt deshalb der Worker
  const name = request.headers.get("x-github-event") ?? "";
  const accepted = name === "release" ? await onRelease(payload as ReleaseEvent) : await handlePrEvent(name, payload);
  return accepted ? Response.json({ status: "accepted" }, { status: 202 }) : Response.json({ status: "ignored" });
}

async function onRelease(event: ReleaseEvent): Promise<boolean> {
  const repo = event.repository?.full_name?.toLowerCase();
  if (!repo || !["published", "released"].includes(event.action ?? "")) return false;

  const pluginIds = (await listPlugins())
    .filter((plugin) => plugin.source === "github" && plugin.ref.toLowerCase() === repo)
    .map((plugin) => plugin.id);
  if (!pluginIds.length) return false;
  await enqueueUpdateCheck({ pluginIds }, `Neues Release in ${event.repository?.full_name}`);
  return true;
}
