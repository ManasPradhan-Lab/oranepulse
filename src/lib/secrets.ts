import "server-only";
// Server-side encryption for secrets the server must be able to use or reveal: service account passwords and AI
// provider API keys. AES-256-GCM with a key from VAULT_SERVER_KEY (32+ random characters; falls back to a key derived
// from AUTH_SECRET in development only). Personal vault entries are NOT encrypted here: they are end-to-end
// encrypted in the browser and the server never sees them.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

function key() {
  const k = process.env.VAULT_SERVER_KEY;
  if (k && k.length >= 32) return createHash("sha256").update(k).digest();
  if (process.env.NODE_ENV === "production" && !process.env.CI) throw new Error("VAULT_SERVER_KEY must be set (32+ random characters)");
  return createHash("sha256").update("pulse-vault:" + (process.env.AUTH_SECRET || "")).digest();
}

export type Sealed = { cipher: string; iv: string; tag: string };

export function seal(plain: string): Sealed {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const cipher = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return { cipher: cipher.toString("base64"), iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64") };
}

export function unseal(s: Sealed): string {
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(s.iv, "base64"));
  d.setAuthTag(Buffer.from(s.tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(s.cipher, "base64")), d.final()]).toString("utf8");
}

/** "••••1234" for showing a stored key. */
export const lastFour = (s: string) => "••••" + s.slice(-4);
