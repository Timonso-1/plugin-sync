import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { FakeSocket } from "./websocket";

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
  commands: string[];
  /** Offene Verbindungen zur Konsole. */
  sockets: FakeSocket[];
  startedAt: number;
  /**
   * Simuliert den Start: gibt den neuen Zustand und den Inhalt von logs/latest.log zurück.
   * Ohne Angabe startet der Server sauber.
   */
  boot?: (plugins: string[]) => { state: string; log: string };
  status: string | null;
  backups: Map<string, Map<string, FakeFile>>;
}

type Failure = "write" | "upload" | "truncate-upload" | "rename" | "silent-rename" | "list";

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
  /** Server, wie sie die Application-API sieht. Schlüssel ist die numerische ID. */
  readonly panelServers = new Map<number, { identifier: string; external_id: string | null; body: Record<string, unknown> }>();
  readonly databases = new Map<number, string>();
  failBackups = false;
  /** Ausgegebene Tokens für die Konsole, das neueste gilt. */
  consoleTokens: string[] = [];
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
    this.http.on("upgrade", (request, stream) => {
      const server = this.servers.get(new URL(request.url!, this.url).searchParams.get("server")!);
      // Wings vergleicht den Origin mit der Adresse des Panels
      if (!server || request.headers.origin !== this.url) return stream.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      const socket = new FakeSocket(request, stream);
      server.sockets.push(socket);
      let known = false;
      socket.onMessage = (text) => {
        const { event, args } = JSON.parse(text) as { event: string; args: string[] };
        if (event === "auth") {
          if (args[0] !== this.consoleTokens.at(-1)) return socket.send({ event: "jwt error", args: ["jwt: invalid"] });
          socket.send({ event: "auth success" });
          if (!known) socket.send({ event: "status", args: [server.state] });
          known = true;
        }
        if (event === "send logs" && server.state !== "offline") {
          for (const line of ["[12:00:00 INFO]: Starting", "\u001b[33m[12:00:01 WARN]: Achtung\u001b[0m"]) socket.send({ event: "console output", args: [line] });
        }
      };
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
    const server: FakeServer = { name, state, files: new Map(), directories: new Set(["/", "/plugins", "/logs"]), powerSignals: [], commands: [], sockets: [],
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

    if (url.pathname.startsWith("/api/application/")) {
      if (request.headers.authorization !== "Bearer app-key") return { status: 401, json: {} };
      return this.application(request.method!, url, body);
    }

    // --- Panel ---
    if (request.headers.authorization !== "Bearer test-key") return { status: 401, json: {} };
    if (url.pathname === "/api/client") {
      return {
        json: { data: [...this.servers].map(([identifier, { name }]) => ({ attributes: { identifier, name } })) },
      };
    }
    if (url.pathname === "/api/client/account") return { json: { attributes: { uuid: "user-uuid" } } };
    const details = url.pathname.match(/^\/api\/client\/servers\/([^/]+)$/);
    if (details) {
      const found = this.servers.get(details[1]);
      if (!found) return { status: 404, json: {} };
      const allocation = { ip: "10.0.0.1", ip_alias: null, port: 25601, is_default: true };
      return {
        json: {
          attributes: {
            status: found.status,
            is_installing: false,
            node: "node-1",
            docker_image: "ghcr.io/pelican-eggs/yolks:java_21",
            limits: { memory: 6144, disk: 20480, cpu: 200, swap: 0, io: 500 },
            relationships: { allocations: { data: [{ attributes: allocation }] } },
          },
        },
      };
    }
    const match = url.pathname.match(/^\/api\/client\/servers\/([^/]+)\/(.+)$/);
    const server = match && this.servers.get(match[1]);
    if (!match || !server) return { status: 404, json: {} };
    const [, id, action] = match;

    const backup = action.match(/^backups\/([^/]+)(\/restore)?$/);
    if (backup) {
      const files = server.backups.get(backup[1]);
      if (!files) return { status: 404, json: {} };
      if (request.method === "DELETE") {
        server.backups.delete(backup[1]);
        return { status: 204 };
      }
      if (backup[2]) {
        // Wings stoppt den Server nicht selbst. Zurückspielen bei laufendem Server wäre ein Fehler im Ablauf.
        if (server.state !== "offline") return { status: 500, json: { error: "server is running" } };
        server.files.clear();
        for (const [name, file] of files) server.files.set(name, file);
        return { status: 204 };
      }
      return { json: { attributes: { uuid: backup[1], is_successful: true, completed_at: "2026-01-01T00:00:00Z" } } };
    }

    switch (action) {
      case "backups": {
        if (this.failBackups) return { status: 400, json: { error: "limit" } };
        const uuid = randomUUID();
        server.backups.set(uuid, new Map(server.files));
        return { json: { attributes: { uuid, is_successful: false, completed_at: null } } };
      }
      case "command": {
        const { command } = JSON.parse(body.toString()) as { command: string };
        if (server.state === "offline") return { status: 502, json: {} };
        server.commands.push(command);
        for (const socket of server.sockets) if (!socket.closed) socket.send({ event: "console output", args: [`[12:00:02 INFO]: Ergebnis von ${command}`] });
        return { status: 204 };
      }
      case "websocket": {
        const token = `token-${this.consoleTokens.length + 1}`;
        this.consoleTokens.push(token);
        return { json: { data: { token, socket: `${this.url.replace("http", "ws")}/ws?server=${id}` } } };
      }
      case "files/write":
        if (this.shouldFail("write")) {
          // Wings leert die Datei zuerst
          this.put(id, url.searchParams.get("file")!, Buffer.alloc(0));
          return { status: 500, json: { error: "disk full" } };
        }
        server.directories.add(path.posix.dirname(url.searchParams.get("file")!));
        this.put(id, url.searchParams.get("file")!, body);
        return { status: 204 };
      case "files/create-folder": {
        const { root, name } = JSON.parse(body.toString()) as { root: string; name: string };
        server.directories.add(path.posix.join("/", root, name));
        return { status: 204 };
      }
      case "databases":
        return {
          json: {
            data: [
              {
                attributes: {
                  host: { address: "10.0.0.2", port: 3306 },
                  name: "s1_test",
                  username: "u1",
                  relationships: { password: { attributes: { password: "test-db-pw" } } },
                },
              },
            ],
          },
        };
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
              resources: {
                uptime: server.state === "offline" ? 0 : Math.max(1, Date.now() - server.startedAt),
                ...(server.state === "offline" ? { memory_bytes: 0, cpu_absolute: 0 } : { memory_bytes: 3_221_225_472, cpu_absolute: 42.5 }),
                disk_bytes: 5_368_709_120,
              },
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

  private application(method: string, url: URL, body: Buffer): { status?: number; json?: unknown } {
    const route = url.pathname.replace("/api/application", "");
    const view = (id: number) => {
      const server = this.panelServers.get(id);
      return server
        ? { json: { attributes: { id, identifier: server.identifier, external_id: server.external_id } } }
        : { status: 404, json: {} };
    };
    if (route === "/users") return { json: { data: [{ attributes: { id: 7, uuid: "user-uuid" } }] } };
    if (route.startsWith("/eggs/")) {
      const variables = { data: [{ attributes: { env_variable: "SERVER_JARFILE", default_value: "server.jar" } }] };
      return { json: { attributes: { relationships: { variables } } } };
    }
    if (route.startsWith("/nodes/")) {
      const data = [
        { attributes: { id: 1, port: 25565, assigned: false } },
        { attributes: { id: 2, port: 25601, assigned: true } },
        { attributes: { id: 3, port: 25602, assigned: false } },
      ];
      return { json: { data, meta: { pagination: { total_pages: 1 } } } };
    }
    if (route === "/servers" && method === "POST") {
      const input = JSON.parse(body.toString()) as Record<string, unknown> & { external_id: string; name: string };
      const id = 100 + this.panelServers.size;
      const identifier = `new${id}`;
      this.panelServers.set(id, { identifier, external_id: input.external_id, body: input });
      const server = this.addServer(identifier, input.name, "offline");
      // Frisch installiert gibt es noch keinen Plugin-Ordner
      server.directories = new Set(["/", "/logs"]);
      this.put(identifier, "/server.jar", Buffer.from("jar"));
      return { status: 201, ...view(id) };
    }
    const external = route.match(/^\/servers\/external\/(.+)$/);
    if (external) {
      const found = [...this.panelServers].find(([, server]) => server.external_id === decodeURIComponent(external[1]));
      return found ? view(found[0]) : { status: 404, json: {} };
    }
    const single = route.match(/^\/servers\/(\d+)(\/databases)?$/);
    if (single) {
      const id = Number(single[1]);
      if (single[2]) {
        if (method === "POST") this.databases.set(id, body.toString());
        return { json: { data: this.databases.has(id) ? [{}] : [] } };
      }
      if (method === "DELETE") {
        const server = this.panelServers.get(id);
        if (!server) return { status: 404, json: {} };
        this.servers.delete(server.identifier);
        this.panelServers.delete(id);
        return { status: 204 };
      }
      return view(id);
    }
    return { status: 404, json: {} };
  }
}
