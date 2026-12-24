import { createHmac, timingSafeEqual } from "node:crypto";

/** Prüft den Header X-Hub-Signature-256 eines GitHub-Webhooks. */
export function verifyGithubSignature(body: string, signature: string | null, secret: string): boolean {
  if (!signature) return false;
  const expected = Buffer.from(`sha256=${createHmac("sha256", secret).update(body).digest("hex")}`);
  const actual = Buffer.from(signature);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
