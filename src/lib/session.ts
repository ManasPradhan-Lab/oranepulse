// Signed session cookie (HS256 JWT). Edge-safe: used by proxy.ts and server code.
import { SignJWT, jwtVerify } from "jose";

export const SESSION_COOKIE = "pulse_session";
export const SESSION_HOURS = 12;

function key() {
  const s = process.env.AUTH_SECRET || "";
  if (s.length < 32 || s === "change-me") throw new Error("AUTH_SECRET must be set to a random string of 32+ characters (see .env.example)");
  return new TextEncoder().encode(s);
}

/** sv = User.sessionVersion when signed; a password reset bumps it and ends older sessions. */
export type Session = { uid: string; name: string; role: string; sv: number };

export async function signSession(s: Session) {
  return new SignJWT(s).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime(`${SESSION_HOURS}h`).sign(key());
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
