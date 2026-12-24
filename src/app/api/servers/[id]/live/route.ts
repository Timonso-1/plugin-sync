import { getServer } from "@/lib/db";
import { serverStatus } from "@/lib/pelican";
import { currentUser } from "@/lib/session";
import { errorMessage } from "@/lib/util";

export const dynamic = "force-dynamic";

/** Aktuelle Auslastung für die Serverseite, sie fragt regelmäßig nach. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return Response.json({ error: "Nicht angemeldet" }, { status: 401 });
  const id = Number((await params).id);
  // Ohne Recht dieselbe Antwort wie bei einem Server, den es nicht gibt
  const server = user.ability.canOn("view", id) ? await getServer(id) : null;
  if (!server) return Response.json({ error: "Server nicht gefunden" }, { status: 404 });
  try {
    return Response.json(await serverStatus(server.pelican_id));
  } catch (error) {
    return Response.json({ error: errorMessage(error) }, { status: 502 });
  }
}
