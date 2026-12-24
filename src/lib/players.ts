import { connect } from "node:net";
import type { ServerRow } from "./db";
import { serverDetails, type Address } from "./pelican";
import { parseAddress } from "./util";

function varInt(value: number): Buffer {
  const bytes: number[] = [];
  let rest = value >>> 0;
  do {
    bytes.push((rest & 0x7f) | (rest > 0x7f ? 0x80 : 0));
    rest >>>= 7;
  } while (rest);
  return Buffer.from(bytes);
}

function readVarInt(buffer: Buffer, offset: number): { value: number; next: number } | null {
  let value = 0;
  for (let index = 0; index < 5; index++) {
    if (offset + index >= buffer.length) return null;
    const byte = buffer[offset + index];
    value |= (byte & 0x7f) << (7 * index);
    if (!(byte & 0x80)) return { value, next: offset + index + 1 };
  }
  throw new Error("Ungültige Antwort");
}

const packet = (...parts: Buffer[]) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([varInt(body.length), body]);
};

const MAX_RESPONSE = 1024 * 1024;

export interface PingResult {
  online: number;
  max: number | null;
  /** Was der Server als Version nennt, z. B. "Paper 1.21.10" oder "Velocity 1.7.2-1.21.10". */
  version: string | null;
  /** Namen einiger Spieler, sofern der Server sie verrät. */
  names: string[];
}

interface PingResponse {
  version?: { name?: unknown };
  players?: { online?: unknown; max?: unknown; sample?: unknown };
}

function parsePing(text: string): PingResult {
  const { version, players } = JSON.parse(text) as PingResponse;
  if (typeof players?.online !== "number") throw new Error("Spielerzahl fehlt in der Antwort");
  const sample = Array.isArray(players.sample) ? (players.sample as { name?: unknown }[]) : [];
  return {
    online: players.online,
    max: typeof players.max === "number" ? players.max : null,
    version: typeof version?.name === "string" ? version.name.slice(0, 60) : null,
    // Manche Plugins missbrauchen die Liste für Werbetext
    names: sample.flatMap((entry) => (typeof entry?.name === "string" && /^\w{3,16}$/.test(entry.name) ? [entry.name] : [])),
  };
}

/** Status-Ping, den auch die Serverliste im Spiel nutzt. */
export function ping({ host, port }: Address, timeoutMs = 5_000): Promise<PingResult> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host, port });
    let data = Buffer.alloc(0);
    const finish = (error: Error | null, result?: PingResult) => {
      clearTimeout(timer);
      socket.destroy();
      if (result) resolve(result);
      else reject(error ?? new Error("Keine Antwort"));
    };
    const timer = setTimeout(() => finish(new Error("Zeitüberschreitung")), timeoutMs);

    socket.on("connect", () => {
      const name = Buffer.from(host);
      const portBytes = Buffer.alloc(2);
      portBytes.writeUInt16BE(port);
      // Handshake mit Protokollversion -1 (beliebig) und Folgezustand 1 (Status), danach die Statusabfrage
      socket.write(packet(varInt(0), varInt(-1), varInt(name.length), name, portBytes, varInt(1)));
      socket.write(packet(varInt(0)));
    });
    socket.on("data", (chunk) => {
      data = Buffer.concat([data, chunk]);
      if (data.length > MAX_RESPONSE) return finish(new Error("Antwort zu groß"));
      try {
        const length = readVarInt(data, 0);
        if (!length || data.length < length.next + length.value) return;
        const id = readVarInt(data, length.next)!;
        const textLength = readVarInt(data, id.next)!;
        const text = data.subarray(textLength.next, textLength.next + textLength.value).toString("utf8");
        finish(null, parsePing(text));
      } catch (error) {
        finish(error as Error);
      }
    });
    socket.on("error", (error) => finish(error));
    socket.on("close", () => finish(new Error("Verbindung geschlossen")));
  });
}

export function pingAddress(server: ServerRow, details: { address: Address | null }): Address | null {
  return server.ping_address ? parseAddress(server.ping_address) : details.address;
}

export async function countPlayers(server: ServerRow): Promise<number> {
  const details = server.ping_address ? { address: null } : await serverDetails(server.pelican_id);
  const address = pingAddress(server, details);
  if (!address) throw new Error("Keine Adresse für die Spielerabfrage bekannt");
  return (await ping(address)).online;
}
