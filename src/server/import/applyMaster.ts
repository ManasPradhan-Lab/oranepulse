import "server-only";
// Master template, after Approve: the Program sheet (details and financials) and the Resources sheet. Streams, modules,
// milestones, team and tasks go through writeProgram() as before. Everything is logged in the Project Log.
import type { Role } from "@prisma/client";
import { db } from "@/lib/db";
import { changeGmLevel, gmLevelOfId } from "@/server/people/generalManagement";
import { audit } from "@/lib/audit";
import { canEdit, canManageProgram, canSeeMoney } from "@/lib/permissions";
import { allocationError } from "@/lib/people";
import { ensureOpenSeats } from "@/server/people/openSeats";
import { formatDate } from "@/lib/dates";
import { getSetting, setSetting, settingDef } from "@/lib/settings";
import type { ParsedProgram } from "./eepWorkbook";
import { ONE_TIME_WORDS, PAYMENT_WORDS, PROGRAM_FIELDS } from "./masterSheetDefs";
import { isPlaceholder, syncFromResource } from "@/lib/personSync";

const fromWords = (map: Record<string, string>, v: string) => {
  const t = v.trim().toLowerCase().replace(/[^a-z]/g, "");
  return Object.entries(map).find(([k, w]) => k.toLowerCase().replace(/_/g, "") === t || w.toLowerCase().replace(/[^a-z]/g, "") === t || w.toLowerCase().replace(/[^a-z]/g, "").startsWith(t))?.[0] ?? null;
};
const day = (s: unknown) => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00Z`) : null);

/** What the Program sheet would change: [label, now, in the file]. Money rows only for money roles. */
export async function programChanges(programId: string, info: ParsedProgram["programInfo"], role: Role) {
  if (!info) return [];
  const p = await db.program.findUniqueOrThrow({ where: { id: programId }, include: { customer: true } });
  const fin = await db.programFinance.findUnique({ where: { programId } });
  const money = canSeeMoney(role);
  const now: Record<string, unknown> = {
    name: p.name, customer: p.customer?.name ?? null, start: p.start ? formatDate(p.start) : null, end: p.end ? formatDate(p.end) : null, currency: p.currency,
    contractValue: p.contractValue == null ? null : Number(p.contractValue), budgetCost: fin?.budgetCost == null ? null : Number(fin.budgetCost), targetMarginPct: fin?.targetMarginPct ?? 25,
  };
  for (const f of PROGRAM_FIELDS) if (f.key.startsWith("finance.")) now[f.key] = await getSetting(programId, f.key as never);
  const out: [string, string, string][] = [];
  for (const f of PROGRAM_FIELDS) {
    if (!(f.key in info) || (f.money && !money)) continue;
    let to = info[f.key];
    if (f.kind === "date" && typeof to === "string") to = formatDate(to);
    if (f.key === "finance.paymentModel" && typeof to === "string") to = fromWords(PAYMENT_WORDS, to) ?? `${to} (not known)`;
    if (f.key === "finance.oneTimeOn" && typeof to === "string") to = fromWords(ONE_TIME_WORDS, to) ?? `${to} (not known)`;
    let was = now[f.key];
    if (f.key === "finance.oneTimeDate" && was) was = formatDate(String(was));
    if (String(was ?? "") !== String(to ?? "")) out.push([f.label, String(was ?? "–"), String(to ?? "–")]);
  }
  return out;
}

export async function applyProgramInfo(programId: string, info: ParsedProgram["programInfo"], userId: string, role: Role) {
  if (!info || !canManageProgram(role)) return { changed: 0, skipped: info ? ["Program sheet: only the Program Manager and above can change the program's details"] : [] };
  const skipped: string[] = [];
  const p = await db.program.findUniqueOrThrow({ where: { id: programId } });
  const data: { name?: string; start?: Date | null; end?: Date | null; currency?: string; customerId?: string | null; contractValue?: number | null } = {};
  if (typeof info.name === "string" && info.name.trim().length >= 2) data.name = info.name.trim().slice(0, 120);
  if (info.start !== undefined) data.start = day(info.start);
  if (info.end !== undefined) data.end = day(info.end);
  if ((data.start ?? p.start) && (data.end ?? p.end) && (data.end ?? p.end)! < (data.start ?? p.start)!) { skipped.push("Program sheet: End is before Start, dates not changed"); delete data.start; delete data.end; }
  if (typeof info.currency === "string") { if (/^[A-Za-z]{3}$/.test(info.currency.trim())) data.currency = info.currency.trim().toUpperCase(); else skipped.push(`Program sheet: currency "${info.currency}" is not 3 letters`); }
  if (typeof info.customer === "string" && info.customer.trim()) {
    const name = info.customer.trim().slice(0, 120);
    const c = await db.customer.findFirst({ where: { name: { equals: name, mode: "insensitive" } } });
    data.customerId = c?.id ?? (await db.customer.create({ data: { id: `cust-${p.number}-${Date.now().toString(36)}`, name } })).id;
  }
  const moneyEdit = canSeeMoney(role) && canEdit(role, "PNL");
  const moneyKeys = PROGRAM_FIELDS.filter((f) => f.money && f.key in info).map((f) => f.key);
  if (moneyKeys.length && !moneyEdit) skipped.push("Program sheet: financial rows need P&L edit rights, so they were left as they are");
  const changes = await programChanges(programId, info, role);
  if (moneyEdit) {
    if (typeof info.contractValue === "number") data.contractValue = info.contractValue;
    if (typeof info.budgetCost === "number" || typeof info.targetMarginPct === "number") {
      const upd = { ...(typeof info.budgetCost === "number" ? { budgetCost: info.budgetCost } : {}), ...(typeof info.targetMarginPct === "number" ? { targetMarginPct: info.targetMarginPct } : {}) };
      await db.programFinance.upsert({ where: { programId }, update: upd, create: { programId, ...upd } });
    }
    for (const k of moneyKeys.filter((x) => x.startsWith("finance."))) {
      let v: unknown = info[k];
      if (k === "finance.paymentModel") v = fromWords(PAYMENT_WORDS, String(v));
      if (k === "finance.oneTimeOn") v = fromWords(ONE_TIME_WORDS, String(v));
      if (v == null) { skipped.push(`Program sheet: ${settingDef(k)?.label} "${info[k]}" is not one of the choices`); continue; }
      try { await setSetting(programId, k, v, userId); } catch (e) { skipped.push(`Program sheet: ${e instanceof Error ? e.message : k}`); }
    }
  }
  if (Object.keys(data).length) await db.program.update({ where: { id: programId }, data });
  if (changes.length)
    await audit("PROGRAM_UPDATED", { userId, entity: "Program", entityId: programId, programId, ref: String(p.number), summary: `master template: ${changes.map(([l, a, b]) => `${l} ${a} → ${b}`).join(", ")}`.slice(0, 1000) });
  return { changed: changes.length, skipped };
}

/** Resources sheet: new people are added; existing ones (same Employee ID, email or name) keep their details, only blank
 *  fields are filled; each gets this program's allocation (refused when it would take them over 100%). */
export async function applyResources(programId: string, rows: ParsedProgram["resourceRows"], userId: string) {
  const out = { added: 0, allocated: 0, gm: 0, skipped: [] as string[], requests: [] as string[] };
  if (!rows?.length) return out;
  const by = { id: userId, orgRole: (await db.user.findUnique({ where: { id: userId }, select: { orgRole: true } }))?.orgRole ?? "" };
  // "Open Position" rows are vacancies, not people: they become open Resource Requests (Manas, 19 Dec).
  const seats = rows.filter((r) => isPlaceholder(r.name));
  if (seats.length) out.requests = await ensureOpenSeats(db, programId, seats.map((r) => ({ designation: r.designation, pct: r.pct, module: r.moduleCode })), userId);
  rows = rows.filter((r) => !isPlaceholder(r.name));
  const mods = await db.module.findMany({ where: { stream: { programId } }, select: { id: true, code: true } });
  for (const r of rows) {
    const found = (r.employeeId ? await db.resource.findFirst({ where: { employeeId: r.employeeId } }) : null)
      ?? (r.email ? await db.resource.findFirst({ where: { email: { equals: r.email, mode: "insensitive" } } }) : null)
      ?? await db.resource.findFirst({ where: { name: { equals: r.name, mode: "insensitive" } } });
    const fill = {
      email: r.email, employeeId: r.employeeId, phone: r.phone, designation: r.designation, resourceType: r.resourceType, location: r.location,
      joinedOn: day(r.joinedOn), weeklyHours: r.weeklyHours,
    };
    let id: string;
    try {
      if (found) {
        id = found.id;
        const blanks = Object.fromEntries(Object.entries(fill).filter(([k, v]) => v != null && (found as Record<string, unknown>)[k] == null));
        if (Object.keys(blanks).length) await db.resource.update({ where: { id }, data: blanks });
      } else {
        id = `RES-${r.name.toUpperCase().replace(/[^A-Z0-9]+/g, "-").slice(0, 40)}-${Math.random().toString(36).slice(2, 6)}`;
        const linked = r.email ? await db.user.findUnique({ where: { email: r.email } }) : null;
        const free = linked && !(await db.resource.findUnique({ where: { userId: linked.id } }));
        await db.resource.create({ data: { id, name: r.name, ...fill, userId: free ? linked!.id : null } });
        out.added++;
      }
      await syncFromResource(db, id); // every resource is a user (login made when the row has an email)
    } catch (e) {
      out.skipped.push(`${r.name}: ${e instanceof Error ? e.message.split("\n").pop() : "could not be saved"}`);
      continue;
    }
    // General Management column: Organization = no allocation here; Project = allocated without a module.
    const gmErr = r.generalManagement ? await changeGmLevel(id, r.generalManagement, by, { source: "master template" }) : null;
    if (gmErr) out.skipped.push(`${r.name}: ${gmErr}`);
    const gm = await gmLevelOfId(id);
    if (gm === "ORG") { out.gm++; continue; }
    // Project-level overhead: allocated here, without a module.
    const mod = gm !== "PROJECT" && r.moduleCode ? mods.find((m) => m.code === r.moduleCode) : null;
    if (gm !== "PROJECT" && r.moduleCode && !mod) out.skipped.push(`${r.name}: no module ${r.moduleCode}, allocated without a module`);
    const err = allocationError(await db.allocation.findMany({ where: { resourceId: id } }), programId, r.pct);
    if (err) { out.skipped.push(`${r.name}: ${err}`); continue; }
    await db.allocation.upsert({ where: { resourceId_programId: { resourceId: id, programId } }, update: { pct: r.pct, moduleId: mod?.id ?? null }, create: { resourceId: id, programId, pct: r.pct, moduleId: mod?.id ?? null } });
    out.allocated++;
  }
  await audit("RESOURCES_IMPORTED", { userId, entity: "Program", entityId: programId, programId, summary: `master template: ${out.added} people added, ${out.allocated} allocated${out.requests.length ? `, ${out.requests.length} open positions raised as requests` : ""}${out.skipped.length ? `, ${out.skipped.length} skipped` : ""}` });
  return out;
}
