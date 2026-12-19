// Resource Contacts grid (Admin): pure rules for email, phone and admin-set passwords. No database, so tests can use it.
import { passwordProblem } from "./password";

export type ContactRow = {
  /** "r:<resourceId>" for a resource, "u:<userId>" for a Pulse account with no resource record. */
  key: string;
  name: string;
  designation: string;
  status: string;
  email: string;
  phone: string;
  /** null = no Pulse account yet (a resource that never signed in). */
  account: { userId: string; role: string; active: boolean; hasPassword: boolean } | null;
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Trims and lowercases. Empty is allowed only for a resource without a Pulse account (the account signs in with it). */
export function emailProblem(email: string, hasAccount: boolean): string | null {
  if (!email) return hasAccount ? "A Pulse account needs an email (it signs in with it)." : null;
  if (email.length > 200 || !EMAIL.test(email)) return "That email does not look right.";
  return null;
}
export const cleanEmail = (s: string) => s.trim().toLowerCase();

/** Keeps +, digits, spaces, dashes, dots and brackets; collapses spaces. "" clears the number. */
export function cleanPhone(s: string) {
  return s.replace(/[\u00a0\s]+/g, " ").trim();
}
export function phoneProblem(phone: string): string | null {
  if (!phone) return null;
  if (!/^\+?[0-9 ().-]+$/.test(phone)) return "Use digits, spaces, + - ( ) only.";
  const digits = phone.replace(/\D/g, "").length;
  if (digits < 6 || digits > 15) return "A phone number has 6 to 15 digits.";
  if (phone.length > 40) return "Too long.";
  return null;
}

/** Same rule as sign-in (10+ characters, a number and a symbol). */
export const adminPasswordProblem = passwordProblem;

const LOWER = "abcdefghijkmnpqrstuvwxyz", UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ", DIGIT = "23456789", SYM = "!@#$%&*?";
/** A random 14-character password that meets the rule (no look-alike characters). `rand(n)` returns 0..n-1. */
export function generatePassword(rand: (n: number) => number) {
  const pick = (s: string) => s[rand(s.length)];
  const all = LOWER + UPPER + DIGIT + SYM;
  const chars = [pick(LOWER), pick(UPPER), pick(DIGIT), pick(SYM), ...Array.from({ length: 10 }, () => pick(all))];
  for (let i = chars.length - 1; i > 0; i--) { const j = rand(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join("");
}
