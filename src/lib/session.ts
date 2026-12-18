// Signed session cookie (HS256 JWT). Edge-safe: used by proxy.ts and server code.
import { SignJWT, jwtVerify } from "jose";

export const SESSION_COOKIE = "pulse_session";
const key = () => new TextEncoder().encode(process.env.AUTH_SECRET || "");

export type Session = { uid: string; name: string; role: string };

export async function signSession(s: Session) {
  return new SignJWT(s).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("12h").sign(key());
}

export async function readSession(token?: string): Promise<Session | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key());
    return { uid: String(payload.uid), name: String(payload.name), role: String(payload.role) };
  } catch {
    return null;
  }
}
