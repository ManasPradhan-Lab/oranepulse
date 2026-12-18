import "server-only";
// File storage for every module (vault documents, FRD PDFs, ticket attachments, resumes ...).
// Dev / Mac: local disk under UPLOAD_DIR (default ./uploads). Later: an S3-compatible bucket (OCI Object Storage)
// behind the same four functions, so callers never change. Keys are opaque; never build one from user input alone.
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { SignJWT, jwtVerify } from "jose";

/** Largest file accepted anywhere (keep next.config.ts body limits in step). */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

// turbopackIgnore: storage paths are runtime data, not source files to trace into the standalone build.
const root = () => path.resolve(/*turbopackIgnore: true*/ process.env.UPLOAD_DIR || path.join(/*turbopackIgnore: true*/ process.cwd(), "uploads"));

function fullPath(key: string) {
  if (!/^[A-Za-z0-9._\-/]+$/.test(key) || key.includes("..")) throw new Error("Bad storage key");
  const p = path.join(/*turbopackIgnore: true*/ root(), key);
  if (!p.startsWith(root() + path.sep)) throw new Error("Bad storage key");
  return p;
}

/** "Q3 report (final).pdf" -> "Q3-report-final-.pdf": safe for keys and Content-Disposition fallbacks. */
export function safeFileName(name: string) {
  const base = path.basename(name || "file").normalize("NFKD").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return (base || "file").slice(-120);
}

export type Stored = { key: string; size: number; sha256: string };

/** Stores bytes under a new unique key below `prefix` (e.g. "PG-EEP/docs"). */
export async function putFile(prefix: string, fileName: string, data: Buffer | Uint8Array): Promise<Stored> {
  if (data.byteLength > MAX_UPLOAD_BYTES) throw new Error("File is larger than 50 MB");
  const cleanPrefix = prefix.replace(/[^A-Za-z0-9_\-/]+/g, "-");
  const key = `${cleanPrefix}/${new Date().toISOString().slice(0, 7)}/${randomUUID()}-${safeFileName(fileName)}`;
  const p = fullPath(key);
  await fs.mkdir(/*turbopackIgnore: true*/ path.dirname(p), { recursive: true });
  await fs.writeFile(/*turbopackIgnore: true*/ p, data, { flag: "wx" });
  return { key, size: data.byteLength, sha256: createHash("sha256").update(data).digest("hex") };
}

export async function getFile(key: string): Promise<Buffer> {
  return fs.readFile(/*turbopackIgnore: true*/ fullPath(key));
}

/** Deletes a stored file; a file that is already gone is not an error. */
export async function deleteFile(key: string) {
  await fs.rm(/*turbopackIgnore: true*/ fullPath(key), { force: true });
}

// ---------------------------------------------------------------- signed download links
// For a caller that has already checked permission and wants to hand out a short-lived link (email, preview, export).
// The link still needs a signed-in session (proxy.ts); the signature pins the exact file and expiry.
const secret = () => new TextEncoder().encode(process.env.AUTH_SECRET || "");

export async function signedUrl(key: string, fileName: string, mime: string, minutes = 10) {
  const t = await new SignJWT({ k: key, n: fileName, m: mime }).setProtectedHeader({ alg: "HS256" })
    .setExpirationTime(`${minutes}m`).sign(secret());
  return `/api/files/${t}`;
}

export async function readSignedToken(token: string): Promise<{ key: string; fileName: string; mime: string } | null> {
  try {
    const { payload } = await jwtVerify(token, secret());
    return { key: String(payload.k), fileName: String(payload.n), mime: String(payload.m) };
  } catch {
    return null;
  }
}

/** Response headers for sending a file inline (preview) or as a download. */
export function fileHeaders(fileName: string, mime: string, size: number, inline: boolean) {
  const ascii = safeFileName(fileName);
  // Only types a browser renders safely are shown inline; everything else downloads.
  const previewable = /^(application\/pdf|image\/(png|jpeg|gif|webp)|text\/plain)$/.test(mime);
  return {
    "Content-Type": previewable ? mime : "application/octet-stream",
    "Content-Length": String(size),
    "Content-Disposition": `${inline && previewable ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
    // Sandbox everything but PDFs (Chrome's PDF viewer refuses to run in a sandboxed document).
    ...(mime === "application/pdf" ? {} : { "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" }),
  };
}
