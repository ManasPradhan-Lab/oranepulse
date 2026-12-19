// Signed session cookie (HS256 JWT). Edge-safe: used by proxy.ts and server code.
import { SignJWT, jwtVerify } from "jose";

export const SESSION_COOKIE = "pulse_session";
export const SESSION_HOURS = 12;
/** Cookie that keeps the last email on this device when "Remember me" is ticked (not a secret; no password). */
export const EMAIL_COOKIE = "pulse_email";

/** "Remember me" length in days: AUTH_REMEMBER_DAYS (default 30, 0 turns the option off). */
export function rememberDays(env = process.env.AUTH_REMEMBER_DAYS) {
  const n = env == null || env === "" ? 30 : Number(env);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), 365) : 0;
}

/** How long a new session lasts: 12 hours, or the remember-me days when asked for and allowed. */
export function sessionHours(remember: boolean, days = rememberDays()) {
  return remember && days > 0 ? days * 24 : SESSION_HOURS;
}

function key() {
  const s = process.env.AUTH_SECRET || "";
  if (s.length < 32 || s === "change-me") throw new Error("AUTH_SECRET must be set to a random string of 32+ characters (see .env.example)");
  return new TextEncoder().encode(s);
}

/** sv = User.sessionVersion when signed; a password reset bumps it and ends older sessions. */
export type Session = { uid: string; name: string; role: string; sv: number };

export async function signSession(s: Session, hours = SESSION_HOURS) {
  return new SignJWT(s).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime(`${hours}h`).sign(key());
}

export async function readSession(token?: string): Promise<Session | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key());
    return { uid: String(payload.uid), name: String(payload.name), role: String(payload.role), sv: Number(payload.sv ?? 0) };
  } catch {
    return null;
  }
}
