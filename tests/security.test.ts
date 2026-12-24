import { beforeEach, describe, expect, it, vi } from "vitest";
import { envProblems } from "@/lib/env";
import { MAX_UPLOAD_BYTES } from "@/lib/limits";
import { isSameOrigin, readLimited } from "@/lib/request";

const auth = vi.hoisted(() => {
  process.env.ALLOWED_USERS = "github:1";
  return vi.fn();
});
vi.mock("@/auth", () => ({ auth }));

describe("Upload", () => {
  const send = async (headers: Record<string, string>) => {
    const { POST } = await import("@/app/api/deploy/route");
    const request = new Request("http://panel.test/api/deploy", {
      method: "POST",
      headers: { "sec-fetch-site": "same-origin", ...headers },
      body: "jar",
    });
    const response = await POST(request);
    return { status: response.status, bodyUsed: request.bodyUsed };
  };

  beforeEach(() => auth.mockReset());

  it("liest ohne Anmeldung keinen Body", async () => {
    auth.mockResolvedValue(null);
    expect(await send({ "content-length": "3" })).toEqual({ status: 401, bodyUsed: false });
  });

  it("lehnt zu große Uploads und solche ohne Größe ab, bevor sie gelesen werden", async () => {
    auth.mockResolvedValue({ user: { id: "github:1", name: "T" } });
    expect(await send({ "content-length": String(MAX_UPLOAD_BYTES * 2) })).toEqual({ status: 413, bodyUsed: false });
    expect(await send({})).toEqual({ status: 411, bodyUsed: false });
  });

  it("lehnt Anfragen fremder Seiten ab, auch mit gültiger Sitzung", async () => {
    auth.mockResolvedValue({ user: { id: "github:1", name: "T" } });
    expect((await send({ "sec-fetch-site": "cross-site", "content-length": "3" })).status).toBe(403);
    expect((await send({ "sec-fetch-site": "same-site", "content-length": "3" })).status).toBe(403);
  });
});

describe("isSameOrigin", () => {
  const check = (headers: Record<string, string>) => isSameOrigin(new Request("http://intern:3000/", { headers }));

  it("vergleicht ohne Sec-Fetch-Site den Origin mit dem Host, auch hinter einem Proxy", () => {
    expect(check({ origin: "https://panel.test", "x-forwarded-host": "panel.test" })).toBe(true);
    expect(check({ origin: "https://boese.test", "x-forwarded-host": "panel.test" })).toBe(false);
    expect(check({ origin: "null", "x-forwarded-host": "panel.test" })).toBe(false);
    expect(check({})).toBe(false);
  });
});

describe("readLimited", () => {
  const request = (body: BodyInit) => new Request("http://x/", { method: "POST", body });

  it("liest bis genau zum Limit", async () => {
    expect(await readLimited(request("äbc"), 4)).toBe("äbc");
    expect(await readLimited(request("äbcd"), 4)).toBeNull();
  });

  it("bricht auch ab, wenn die Größe nicht angekündigt ist", async () => {
    let sent = 0;
    const endless = new ReadableStream({
      pull(controller) {
        sent++;
        controller.enqueue(new Uint8Array(1024));
      },
    });
    const body = new Request("http://x/", { method: "POST", body: endless, duplex: "half" } as RequestInit);
    expect(await readLimited(body, 10 * 1024)).toBeNull();
    expect(sent).toBeLessThan(20);
  });
});

describe("envProblems", () => {
  const good = {
    DATABASE_URL: "mysql://u:p@localhost/db",
    AUTH_SECRET: "x".repeat(44),
    ALLOWED_USERS: "github:1,discord:2",
    PELICAN_URL: "https://panel.example.de",
    PELICAN_API_KEY: "geheim",
  };

  it("ist bei vollständiger Konfiguration still", () => {
    expect(envProblems(good)).toEqual([]);
    expect(envProblems({ ...good, PELICAN_URL: "http://localhost:8000", AUTH_URL: "http://localhost:3000" })).toEqual([]);
  });

  it("meldet Fehlendes und Unsicheres, ohne Werte zu verraten", () => {
    const problems = envProblems({
      AUTH_SECRET: "kurzgeheim",
      ALLOWED_USERS: "Timonso-1",
      PELICAN_URL: "http://panel.example.de",
      GITHUB_WEBHOOK_SECRET: "webhookpw",
    });
    expect(problems).toHaveLength(6);
    expect(problems.join()).not.toMatch(/kurzgeheim|Timonso|webhookpw/);
  });
});
