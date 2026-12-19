// Profile photos: which images are accepted. Pure, so tests can use it.
export const PHOTO_MAX_BYTES = 2 * 1024 * 1024;
export type PhotoType = { mime: "image/png" | "image/jpeg" | "image/webp"; ext: "png" | "jpg" | "webp" };

/** Reads the file's first bytes (never its name or the browser's claim): PNG, JPEG or WebP only, so nothing scriptable is served. */
export function photoType(b: Uint8Array): PhotoType | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { mime: "image/png", ext: "png" };
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (b.length >= 12 && String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return { mime: "image/webp", ext: "webp" };
  return null;
}
export const photoMime = (key: string) => (key.endsWith(".png") ? "image/png" : key.endsWith(".webp") ? "image/webp" : "image/jpeg");
/** URL of a user's photo; v busts the browser cache after a change. */
export const photoUrl = (u: { id: string; photoKey: string | null }) => (u.photoKey ? `/api/avatar/${encodeURIComponent(u.id)}?v=${encodeURIComponent(u.photoKey.slice(-12))}` : null);
