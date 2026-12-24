import { permissionsOf } from "@/lib/access";
import { openConsole, type ConsoleEvent } from "@/lib/console";
import { getServer } from "@/lib/db";
import { Ability } from "@/lib/permissions";
import { currentUser } from "@/lib/session";
import { errorMessage } from "@/lib/util";

export const dynamic = "force-dynamic";

/** Sammelt Zeilen kurz, damit ein Server mit viel Ausgabe nicht tausende einzelne Nachrichten auslöst. */
const FLUSH_MS = 100;
/** Hält die Verbindung durch Proxys offen und prüft dabei, ob das Recht noch besteht. */
const CHECK_MS = 20_000;

/** Konsole als Server-Sent Events. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return Response.json({ error: "Nicht angemeldet" }, { status: 401 });
  const id = Number((await params).id);
  const server = user.ability.canOn("console", id) ? await getServer(id) : null;
  if (!server) return Response.json({ error: "Server nicht gefunden" }, { status: 404 });

  const encoder = new TextEncoder();
  let stop = () => undefined as void;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let done = false;
      let connection: { close: () => void } | null = null;
      let pending: ConsoleEvent[] = [];
      const write = (chunk: string) => {
        if (!done) controller.enqueue(encoder.encode(chunk));
      };
      const flush = () => {
        if (!pending.length) return;
        write(`data: ${JSON.stringify(pending)}\n\n`);
        pending = [];
      };
      const flushing = setInterval(flush, FLUSH_MS);
      const checking = setInterval(async () => {
        write(": offen\n\n");
        const allowed = await permissionsOf(user.id).then((permissions) => new Ability(permissions).canOn("console", id), () => true);
        if (!allowed) stop();
      }, CHECK_MS);
      stop = () => {
        if (done) return;
        flush();
        done = true;
        clearInterval(flushing);
        clearInterval(checking);
        connection?.close();
        try {
          controller.close();
        } catch {
          // Der Browser hat die Verbindung schon beendet
        }
      };
      request.signal.addEventListener("abort", () => stop());
      try {
        connection = await openConsole(server.pelican_id, (event) => pending.push(event), () => stop());
        // Während des Verbindens abgebrochen
        if (done) connection.close();
      } catch (error) {
        pending.push({ type: "error", message: errorMessage(error) });
        stop();
      }
    },
    cancel: () => stop(),
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      // Sonst sammelt nginx die Ausgabe, statt sie sofort weiterzugeben
      "X-Accel-Buffering": "no",
    },
  });
}
