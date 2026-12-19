import "server-only";
// Masters: reading the dropdown lists. Every form that offers one of these lists calls getOptions, never a hard-coded array.
import { db } from "@/lib/db";
import { initialValues, masterList, type MasterKey, type MasterList, type MasterUse } from "@/lib/masters";

// Prisma delegates looked up by model name (the registry names them), so one helper serves every list.
type Delegate = {
  groupBy: (a: unknown) => Promise<Record<string, unknown>[]>;
  updateMany: (a: unknown) => Promise<{ count: number }>;
};
export const delegate = (model: string) => (db as unknown as Record<string, Delegate>)[model];

/** Values on records, with how many records hold each one, across every place the list is used. */
export async function usage(list: MasterList): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const u of list.usedIn) {
    const rows = await delegate(u.model).groupBy({ by: [u.field], where: u.where ?? {}, _count: { _all: true } });
    for (const r of rows) {
      const v = r[u.field] as string | null;
      if (!v) continue;
      out.set(v, (out.get(v) ?? 0) + (r._count as { _all: number })._all);
    }
  }
  return out;
}

/** The list as the Masters grid shows it. saved = false means the Admin hasn't saved it yet and these are the starting values. */
export async function listRows(key: string) {
  const list = masterList(key);
  if (!list) throw new Error(`Unknown list ${key}`);
  const [stored, used] = await Promise.all([db.masterValue.findMany({ where: { list: key }, orderBy: [{ sort: "asc" }, { label: "asc" }] }), usage(list)]);
  const rows = stored.length
    ? stored.map((r) => ({ id: r.id, label: r.label, active: r.active }))
    : initialValues(list, [...used.keys()]).map((label, i) => ({ id: `new:${i}`, label, active: true }));
  const known = new Set(rows.map((r) => r.label));
  const stray = [...used.keys()].filter((v) => !known.has(v)).sort();
  return { list, saved: stored.length > 0, rows: rows.map((r) => ({ ...r, inUse: used.get(r.label) ?? 0 })), stray: stray.map((v) => ({ label: v, inUse: used.get(v)! })) };
}

/** Active values of a list, in the Admin's order. Before the first save: built-in values plus any values already on records. */
export async function getOptions(key: MasterKey): Promise<string[]> {
  const list = masterList(key);
  if (!list) return [];
  const stored = await db.masterValue.findMany({ where: { list: key }, orderBy: [{ sort: "asc" }, { label: "asc" }], select: { label: true, active: true } });
  if (stored.length) return stored.filter((r) => r.active).map((r) => r.label);
  return initialValues(list, [...(await usage(list)).keys()]);
}

export async function getOptionsMap<K extends MasterKey>(keys: K[]): Promise<Record<K, string[]>> {
  const vals = await Promise.all(keys.map((k) => getOptions(k)));
  return Object.fromEntries(keys.map((k, i) => [k, vals[i]])) as Record<K, string[]>;
}

export type { MasterUse };
