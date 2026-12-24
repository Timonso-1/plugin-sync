import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

interface FakeFile {
  data: Buffer;
  modified: string;
}

export interface FakeServer {
  name: string;
  state: string;
  files: Map<string, FakeFile>;
  /** Ordner bleiben auch leer bestehen. */
  directories: Set<string>;
  powerSignals: string[];
  startedAt: number;
  /**
   * Simuliert den Start: gibt den neuen Zustand und den Inhalt von logs/latest.log zurück.
   * Ohne Angabe startet der Server sauber.
   */
  boot?: (plugins: string[]) => { state: string; log: string };
  status: string | null;
  backups: Map<string, Map<string, FakeFile>>;
}

type Failure = "upload" | "truncate-upload" | "rename" | "silent-rename" | "list";

/**
 * Panel und Wings in einem. Bildet das Verhalten nach, auf das sich PluginSync verlässt:
 * Umbenennen über Ordner hinweg legt den Zielordner an, ein vorhandenes Ziel ist ein Fehler,
 * eine fehlende Quelle wird stillschweigend ignoriert.
 */
export class FakePelican {
  readonly servers = new Map<string, FakeServer>();
  readonly requests: string[] = [];
  /** Wird beim nächsten passenden Aufruf ausgelöst und danach entfernt. */
  failNext: Failure[] = [];
  url = "";
  private http!: Server;
  private clock = 0;

  async start(port = 0): Promise<void> {
    this.http = createServer((request, response) => {
      this.handle(request).then(
        ({ status = 200, json, body }) => {
          response.writeHead(status, { "Content-Type": json === undefined ? "application/octet-stream" : "application/json" });
          response.end(json === undefined ? body : JSON.stringify(json));
        },
        (error) => {
          response.writeHead(500);
          response.end(String(error));
        },
      );
    });
    await new Promise<void>((resolve) => this.http.listen(port, "127.0.0.1", resolve));
    this.url = `http://127.0.0.1:${(this.http.address() as AddressInfo).port}`;
  }

  stop(): Promise<void> {
    return new Promise((resolve) => {
      this.http.close(() => resolve());
      this.http.closeAllConnections();
    });
  }

  addServer(id: string, name = id, state = "running"): FakeServer {
    const server: FakeServer = { name, state, files: new Map(), directories: new Set(["/", "/plugins", "/logs"]), powerSignals: [],
      startedAt: Date.now() - 3_600_000, status: null, backups: new Map() };
    this.servers.set(id, server);
    return server;
  }

  put(id: string, file: string, data: Buffer): void {
    this.clock += 1;
    this.servers.get(id)!.files.set(file, { data, modified: new Date(1_700_000_000_000 + this.clock * 1000).toISOString() });
  }

  names(id: string, directory: string): string[] {
    return [...this.servers.get(id)!.files.keys()]
      .filter((file) => path.posix.dirname(file) === directory)
      .map((file) => path.posix.basename(file))
      .sort();
  }

  private power(id: string, signal: string): void {
    const server = this.servers.get(id)!;
    server.powerSignals.push(signal);
    if (signal === "stop" || signal === "kill") {
      server.state = "offline";
      return;
    }
    const { state, log } = server.boot?.(this.names(id, "/plugins")) ?? { state: "running", log: "Done (1.0s)!" };
    server.state = state;
    server.startedAt = Date.now();
    this.put(id, "/logs/latest.log", Buffer.from(log));
  }

  private shouldFail(kind: Failure): boolean {
    const index = this.failNext.indexOf(kind);
    if (index === -1) return false;
    this.failNext.splice(index, 1);
    return true;
  }

  private async handle(request: IncomingMessage): Promise<{ status?: number; json?: unknown; body?: Buffer }> {
    const url = new URL(request.url!, this.url);
    this.requests.push(`${request.method} ${url.pathname}`);
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks);

    // --- Wings, über signierte URLs ohne API-Key ---
    if (url.pathname === "/wings/download") {
      return { body: this.servers.get(url.searchParams.get("server")!)!.files.get(url.searchParams.get("file")!)!.data };
    }
    if (url.pathname === "/wings/upload") {
      if (this.shouldFail("upload")) return { status: 500, json: { error: "disk full" } };
      const form = await new Response(new Uint8Array(body), {
        headers: { "Content-Type": request.headers["content-type"]! },
      }).formData();
      const file = form.get("files") as File;
      let data = Buffer.from(await file.arrayBuffer());
      if (this.shouldFail("truncate-upload")) data = data.subarray(0, 10);
      this.put(url.searchParams.get("server")!, path.posix.join("/", url.searchParams.get("directory")!, file.name), data);
      return { json: {} };
    }

    // --- Panel ---
    if (request.headers.authorization !== "Bearer test-key") return { status: 401, json: {} };
    if (url.pathname === "/api/client") {
      return {
        json: { data: [...this.servers].map(([identifier, { name }]) => ({ attributes: { identifier, name } })) },
      };
    }
    const match = url.pathname.match(/^\/api\/client\/servers\/([^/]+)\/(.+)$/);
    const server = match && this.servers.get(match[1]);
    if (!match || !server) return { status: 404, json: {} };
    const [, id, action] = match;

    switch (action) {
      case "files/list": {
        if (this.shouldFail("list")) return { status: 500, json: {} };
        const directory = path.posix.join("/", url.searchParams.get("directory")!);
        if (!server.directories.has(directory)) return { status: 500, json: {} };
        const entries = new Map<string, unknown>();
        for (const name of server.directories) {
          if (name !== "/" && path.posix.dirname(name) === directory) {
            const attributes = { name: path.posix.basename(name), size: 4096, is_file: false, modified_at: "" };
            entries.set(attributes.name, { attributes });
          }
        }
        for (const [file, { data, modified }] of server.files) {
          if (path.posix.dirname(file) !== directory) continue;
          const name = path.posix.basename(file);
          entries.set(name, { attributes: { name, size: data.length, is_file: true, modified_at: modified } });
        }
        return { json: { data: [...entries.values()] } };
      }
      case "files/download":
        return {
          json: {
            attributes: { url: `${this.url}/wings/download?server=${id}&file=${encodeURIComponent(path.posix.join("/", url.searchParams.get("file")!))}` },
          },
        };
      case "files/upload":
        return { json: { attributes: { url: `${this.url}/wings/upload?server=${id}` } } };
      case "files/rename": {
        if (this.shouldFail("rename")) return { status: 500, json: {} };
        if (this.shouldFail("silent-rename")) return { status: 204 };
        const { root, files } = JSON.parse(body.toString()) as { root: string; files: { from: string; to: string }[] };
        for (const { from, to } of files) {
          const source = path.posix.join("/", root, from);
          const target = path.posix.join("/", root, to);
          const file = server.files.get(source);
          if (server.files.has(target)) return { status: 400, json: { error: "destination already exists" } };
          if (!file) continue;
          server.files.delete(source);
          server.files.set(target, file);
          server.directories.add(path.posix.dirname(target));
        }
        return { status: 204 };
      }
      case "files/delete": {
        const { root, files } = JSON.parse(body.toString()) as { root: string; files: string[] };
        for (const file of files) server.files.delete(path.posix.join("/", root, file));
        return { status: 204 };
      }
      case "resources":
        return {
          json: {
            attributes: {
              current_state: server.state,
              resources: { uptime: server.state === "offline" ? 0 : Math.max(1, Date.now() - server.startedAt) },
            },
          },
        };
      case "power":
        this.power(id, (JSON.parse(body.toString()) as { signal: string }).signal);
        return { status: 204 };
      default:
        return { status: 404, json: {} };
    }
  }
}
