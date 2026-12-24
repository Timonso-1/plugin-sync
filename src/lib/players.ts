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

/** Fragt die Spielerzahl über den Status-Ping ab, den auch die Serverliste im Spiel nutzt. */
export function pingPlayers({ host, port }: Address, timeoutMs = 5_000): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host, port });
    let data = Buffer.alloc(0);
    const finish = (error: Error | null, players = 0) => {
      clearTimeout(timer);
      socket.destroy();
      if (error) reject(error);
      else resolve(players);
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
        const online = (JSON.parse(text) as { players?: { online?: unknown } }).players?.online;
        if (typeof online !== "number") throw new Error("Spielerzahl fehlt in der Antwort");
        finish(null, online);
      } catch (error) {
        finish(error as Error);
      }
    });
    socket.on("error", (error) => finish(error));
    socket.on("close", () => finish(new Error("Verbindung geschlossen")));
  });
}

export async function countPlayers(server: ServerRow): Promise<number> {
  const address = server.ping_address
    ? parseAddress(server.ping_address)
    : (await serverDetails(server.pelican_id)).address;
  if (!address) throw new Error("Keine Adresse für die Spielerabfrage bekannt");
  return pingPlayers(address);
}
