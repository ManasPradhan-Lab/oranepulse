import "server-only";
// Email one-time codes (auth note): 6 digits, single use, 10 minutes, at most 5 tries. Only an HMAC of the code is stored.
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { db } from "./db";

export const OTP_MINUTES = 10;
export const OTP_MAX_ATTEMPTS = 5;
export type OtpPurpose = "LOGIN" | "RESET" | "VAULT"; // VAULT: reveal a shared service account (M6)

const hash = (userId: string, code: string) =>
  createHmac("sha256", process.env.AUTH_SECRET || "").update(`${userId}:${code}`).digest("hex");

/** Creates a new code and voids any earlier unused one for the same purpose. Returns the plain code to email. */
export async function issueOtp(userId: string, purpose: OtpPurpose) {
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await db.$transaction([
    db.otpCode.updateMany({ where: { userId, purpose, usedAt: null }, data: { usedAt: new Date() } }),
    db.otpCode.create({ data: { userId, purpose, codeHash: hash(userId, code), expiresAt: new Date(Date.now() + OTP_MINUTES * 60_000) } }),
  ]);
  return code;
}

/** True once per valid code. Wrong guesses count against the code; after 5 it is void. */
export async function verifyOtp(userId: string, purpose: OtpPurpose, code: string) {
  const row = await db.otpCode.findFirst({
    where: { userId, purpose, usedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
  });
  if (!row || row.attempts >= OTP_MAX_ATTEMPTS) return false;
  const a = Buffer.from(row.codeHash, "hex");
  const b = Buffer.from(hash(userId, code.trim()), "hex");
  const ok = /^\d{6}$/.test(code.trim()) && a.length === b.length && timingSafeEqual(a, b);
  // Claim the code atomically so two parallel submits cannot both use it.
  const claimed = ok
    ? (await db.otpCode.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } })).count === 1
    : (await db.otpCode.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } }), false);
  return claimed;
}
