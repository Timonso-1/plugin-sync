import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

/** Kleiner WebSocket-Server für Tests: nur kurze Textnachrichten, wie Wings sie verschickt. */
export class FakeSocket {
  onMessage: (text: string) => void = () => undefined;

  constructor(
    request: IncomingMessage,
    private readonly stream: Duplex,
  ) {
    const accept = createHash("sha1").update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    stream.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    let buffer = Buffer.alloc(0);
    stream.on("error", () => undefined);
    stream.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        if (buffer.length < 6) return;
        const long = (buffer[1] & 127) === 126;
        const length = long ? buffer.readUInt16BE(2) : buffer[1] & 127;
        const start = long ? 8 : 6;
        if (buffer.length < start + length) return;
        const mask = buffer.subarray(start - 4, start);
        const data = buffer.subarray(start, start + length).map((byte, index) => byte ^ mask[index % 4]);
        const opcode = buffer[0] & 15;
        buffer = buffer.subarray(start + length);
        if (opcode === 8) return void stream.end();
        if (opcode === 1) this.onMessage(Buffer.from(data).toString());
      }
    });
  }

  send(message: { event: string; args?: string[] }): void {
    const data = Buffer.from(JSON.stringify(message));
    const head = data.length < 126 ? Buffer.from([0x81, data.length]) : Buffer.from([0x81, 126, data.length >> 8, data.length & 255]);
    this.stream.write(Buffer.concat([head, data]));
  }

  get closed(): boolean {
    return this.stream.destroyed || this.stream.writableEnded;
  }

  close(): void {
    this.stream.destroy();
  }
}
