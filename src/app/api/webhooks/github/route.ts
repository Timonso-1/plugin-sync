import { listPlugins } from "@/lib/db";
import { enqueueUpdateCheck } from "@/lib/updater";
import { verifyGithubSignature } from "@/lib/webhook";

export const dynamic = "force-dynamic";

interface ReleaseEvent {
  action?: string;
  repository?: { full_name?: string };
}

/** Startet den Check sofort, wenn GitHub ein neues Release meldet, statt auf das Intervall zu warten. */
export async function POST(request: Request) {
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  if (!secret) return Response.json({ error: "Webhook ist nicht eingerichtet" }, { status: 404 });

  const body = await request.text();
  if (!verifyGithubSignature(body, request.headers.get("x-hub-signature-256"), secret)) {
    return Response.json({ error: "Ungültige Signatur" }, { status: 401 });
  }
  if (request.headers.get("x-github-event") !== "release") return Response.json({ status: "ignored" });

  let event: ReleaseEvent;
  try {
    event = JSON.parse(body) as ReleaseEvent;
  } catch {
    return Response.json({ error: "Kein JSON. Content type im Webhook auf application/json stellen." }, { status: 400 });
  }
  const repo = event.repository?.full_name?.toLowerCase();
  if (!repo || !["published", "released"].includes(event.action ?? "")) return Response.json({ status: "ignored" });

  const pluginIds = (await listPlugins())
    .filter((plugin) => plugin.source === "github" && plugin.ref.toLowerCase() === repo)
    .map((plugin) => plugin.id);
  if (!pluginIds.length) return Response.json({ status: "ignored" });

  // GitHub bricht nach 10 Sekunden ab, den Deploy übernimmt deshalb der Worker
  await enqueueUpdateCheck({ pluginIds }, `Neues Release in ${event.repository?.full_name}`);
  return Response.json({ status: "accepted" }, { status: 202 });
}
