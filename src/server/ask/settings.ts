import "server-only";
// Ask Pulse settings (Admin > AI Assistant). Keys stay on the server: env vars GEMINI_API_KEY / ANTHROPIC_API_KEY
// win; otherwise a key set in Admin is stored sealed (src/lib/secrets.ts) and only its last 4 characters are shown.
import { db } from "@/lib/db";
import { lastFour, seal, unseal, type Sealed } from "@/lib/secrets";

export type Provider = "gemini" | "claude";
export const RECORD_TYPES = ["TASK", "GAP", "DEPENDENCY", "RISK", "OPEN_ITEM", "MEETING"] as const;
export type RecordType = (typeof RECORD_TYPES)[number];
export const TYPE_LABEL: Record<RecordType, string> = { TASK: "Tasks", GAP: "Requirements (Gaps)", DEPENDENCY: "Dependencies", RISK: "Risks", OPEN_ITEM: "Open Items and Decisions", MEETING: "Meetings and Actions" };

export const MODELS: Record<Provider, string[]> = {
  gemini: ["gemini-2.5-flash", "gemini-2.5-pro"],
  claude: ["claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-5-5"],
};

export type AiSettings = {
  provider: Provider; model: string; maxPerDay: number; recordsPerAnswer: number; customersCanAsk: boolean; types: RecordType[];
  keys: Partial<Record<Provider, Sealed & { last4: string }>>;
};

const DEFAULTS: AiSettings = { provider: "gemini", model: "gemini-2.5-flash", maxPerDay: 50, recordsPerAnswer: 12, customersCanAsk: false, types: [...RECORD_TYPES], keys: {} };
const ENV: Record<Provider, string> = { gemini: "GEMINI_API_KEY", claude: "ANTHROPIC_API_KEY" };

export async function getAiSettings(): Promise<AiSettings> {
  const row = await db.appSetting.findUnique({ where: { key: "ai" } });
  return { ...DEFAULTS, ...((row?.value as Partial<AiSettings>) ?? {}) };
}

export async function saveAiSettings(s: AiSettings, by: string) {
  await db.appSetting.upsert({ where: { key: "ai" }, update: { value: s, updatedBy: by }, create: { key: "ai", value: s, updatedBy: by } });
}

export function sealKey(key: string) { return { ...seal(key), last4: lastFour(key) }; }

/** The provider's key, or null. Never sent to the browser. */
export function apiKey(s: AiSettings, p: Provider): string | null {
  const env = process.env[ENV[p]];
  if (env) return env;
  const k = s.keys[p];
  try { return k ? unseal(k) : null; } catch { return null; }
}

/** What Admin sees for a key: where it comes from and its last 4 characters. */
export function keyStatus(s: AiSettings, p: Provider): string {
  const env = process.env[ENV[p]];
  if (env) return `Set on the server (${ENV[p]}) ${lastFour(env)}`;
  return s.keys[p] ? `Set in Admin ${s.keys[p]!.last4}` : "Not Set";
}
