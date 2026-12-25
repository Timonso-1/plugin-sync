import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

/**
 * Next bettet eigene Skripte ohne Nonce ein, deshalb 'unsafe-inline'. Fremde Skripte, Frames und
 * Verbindungen zu anderen Servern bleiben trotzdem gesperrt.
 */
const CSP = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://avatars.githubusercontent.com https://cdn.discordapp.com",
  `connect-src 'self'${isDev ? " ws:" : ""}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self' https://github.com https://discord.com",
  "frame-ancestors 'none'",
].join("; ");

const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: CSP },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  // Browser beachten den Header nur über https, lokal ändert er nichts
  ...(isDev ? [] : [{ key: "Strict-Transport-Security", value: "max-age=31536000" }]),
];

const config: NextConfig = {
  // Nur im Docker-Build, lokal funktioniert so weiterhin "next start"
  output: process.env.STANDALONE === "1" ? "standalone" : undefined,
  // Verhindert, dass Next eine package-lock.json aus einem übergeordneten Ordner als Root nimmt
  outputFileTracingRoot: process.cwd(),
  poweredByHeader: false,
  // Configs dürfen 1 MiB groß sein (MAX_CONFIG_BYTES), Next erlaubt ohne Angabe nur 1 MB je Anfrage
  experimental: { serverActions: { bodySizeLimit: "2mb" } },
  headers: async () => [{ source: "/:path*", headers: SECURITY_HEADERS }],
};

export default config;
