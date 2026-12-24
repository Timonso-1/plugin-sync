import { consoleAccess } from "./pelican";

export type ConsoleEvent = { type: "line"; text: string } | { type: "state"; state: string } | { type: "error"; message: string };

/** Von Wings verschickte Ereignisse, die Zeilen für die Konsole enthalten. */
const OUTPUT = new Set(["console output", "install output", "daemon message"]);

/**
 * Verbindet sich mit der Konsole eines Servers. Die Verbindung läuft vom Panel zu Wings, nicht vom Browser:
 * Das Token trägt alle Rechte des API-Keys und darf den Server nicht verlassen.
 */
export async function openConsole(
  server: string,
  onEvent: (event: ConsoleEvent) => void,
  onClose: () => void,
): Promise<{ close: () => void }> {
  const { token, socket } = await consoleAccess(server);
  // Wings lässt nur Verbindungen zu, deren Origin die Adresse des Panels ist
  const origin = process.env.PELICAN_URL!.replace(/\/+$/, "");
  const options = { headers: { Origin: origin } } as unknown as string[];
  const ws = new WebSocket(socket, options);
  const send = (event: string, args: string[] = []) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ event, args }));
  };
  let closed = false;
  let authenticated = false;

  ws.onopen = () => send("auth", [token]);
  ws.onmessage = ({ data }) => {
    let message: { event?: unknown; args?: unknown };
    try {
      message = JSON.parse(String(data)) as typeof message;
    } catch {
      return;
    }
    const event = String(message.event);
    const text = Array.isArray(message.args) ? message.args.map(String).join(" ") : "";
    if (event === "auth success") {
      // Kommt nach jeder Verlängerung noch einmal, das alte Log soll nicht doppelt erscheinen
      if (!authenticated) send("send logs");
      authenticated = true;
    } else if (OUTPUT.has(event)) onEvent({ type: "line", text });
    else if (event === "status") onEvent({ type: "state", state: text });
    else if (event === "token expiring" || event === "token expired") {
      consoleAccess(server).then(
        (fresh) => send("auth", [fresh.token]),
        () => ws.close(),
      );
    } else if (event === "jwt error" || event === "daemon error") onEvent({ type: "error", message: text });
  };
  ws.onclose = () => {
    if (closed) return;
    closed = true;
    if (!authenticated) {
      onEvent({
        type: "error",
        message:
          "Wings hat die Verbindung abgelehnt. PELICAN_URL muss genau der Adresse entsprechen, die in der config.yml von Wings unter remote steht, oder dort unter allowed_origins eingetragen sein.",
      });
    }
    onClose();
  };
  ws.onerror = () => undefined;

  return {
    close: () => {
      closed = true;
      ws.close();
    },
  };
}
