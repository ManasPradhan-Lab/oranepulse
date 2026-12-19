"use server";
// Create a program shell (number, code, portfolio, customer). Its plan comes from Import Plan or the grid.
import { planCloseRelease } from "@/lib/handover";
import { applyCloseWork, closeTasksMode, closeWorkLine, planCloseWork, type CloseWorkResult } from "@/lib/closeWork";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { canCreateProgram, canManageProgram, isOrgWide, roleIn } from "@/lib/permissions";
import { allSettings, getSetting, setSetting } from "@/lib/settings";
import { purgeProjectLog } from "@/lib/projectLog";
import { nextProjectNumber } from "@/lib/refs";
import { formatDate, parseDateInput } from "@/lib/dates";
import { codeFormatError, freshProgramId, normCode } from "@/lib/programCode";
import { startImport } from "@/server/import/startImport";

const Input = z.object({
  name: z.string().trim().min(2, "Enter a program name.").max(120),
  code: z.string().transform(normCode).superRefine((c, ctx) => { const m = codeFormatError(c); if (m) ctx.addIssue({ code: "custom", message: m }); }),
  digit: z.coerce.number().int().min(1).max(9),
  portfolioId: z.string().min(1, "Choose a portfolio."),
  customer: z.string().trim().max(120).optional(),
  start: z.string().optional(),
  end: z.string().optional(),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).default("USD"),
});

/** A message a person can act on, never a raw database error. */
function friendly(e: unknown, fallback: string): string {
  const code = (e as { code?: string })?.code;
  if (code === "P2002") {
    const t = String((e as { meta?: { target?: unknown } }).meta?.target ?? "");
    return t.includes("code") ? "That short code is already used by another program." : t.includes("number") ? "That project number was just taken. Please try again." : "Something with the same name already exists. Please try again.";
  }
  const msg = e instanceof Error ? e.message : "";
  return msg && !/prisma|invocation|constraint/i.test(msg) ? msg : fallback;
}

export async function createProgram(form: FormData) {
  const user = await requireUser();
  if (!canCreateProgram(user.orgRole)) throw new Error("Only Admin, Portfolio or Program Managers can create a program.");
  const raw = Object.fromEntries(form.entries());
  const back = (e: string): never => {
    const q = new URLSearchParams({ e, name: String(raw.name ?? ""), code: String(raw.code ?? ""), customer: String(raw.customer ?? "") });
    redirect(`/programs/new?${q}`);
  };
  const r = Input.safeParse(raw);
  if (!r.success) return back(r.error.issues[0].message);
  const v = r.data;
  const start = v.start ? parseDateInput(v.start) : null;
  const end = v.end ? parseDateInput(v.end) : null;
  if (v.start && !start) return back("Start date not understood. Try DDMM, e.g. 0104.");
  if (v.end && !end) return back("End date not understood. Try DDMM, e.g. 3112.");
  if (start && end && end < start) return back("End date is before the start date.");

  let created: { id: string; code: string; number: number };
  try {
    created = await db.$transaction(async (tx) => {
      if (await tx.program.findUnique({ where: { code: v.code } })) throw new Error(`Code ${v.code} is already used.`);
      const taken = (await tx.program.findMany({ select: { number: true } })).map((p) => p.number);
      const number = nextProjectNumber(v.digit, taken);
      let customerId: string | null = null;
      if (v.customer) {
        const c = await tx.customer.findFirst({ where: { name: { equals: v.customer, mode: "insensitive" } } });
        customerId = c?.id ?? (await tx.customer.create({ data: { id: `cust-${number}`, name: v.customer } })).id;
      }
      const p = await tx.program.create({
        data: {
          id: await freshProgramId(tx, v.code), number, code: v.code, name: v.name, type: v.digit === 3 ? "AMS" : "PROJECT",
          portfolioId: v.portfolioId, customerId, start, end, currency: v.currency,
        },
      });
      if (!isOrgWide(user.orgRole)) await tx.membership.create({ data: { userId: user.id, programId: p.id, role: "PROGRAM_MGR" } });
      return p;
    });
  } catch (e) {
    return back(friendly(e, "The program could not be created."));
  }
  await audit("PROGRAM_CREATED", { userId: user.id, entity: "Program", entityId: created.id, ref: String(created.number), summary: `created program ${created.number} ${created.code}`, detail: { number: created.number, code: created.code } });
  revalidatePath("/programs");
  // Created from the master template: read it now and open the preview to approve (nothing is saved until then).
  const master = form.get("master");
  if (master instanceof File && master.size) {
    const r = await startImport(created, user.id, master, "TASK_TEMPLATE");
    if ("jobId" in r) redirect(`/programs/${encodeURIComponent(created.code)}/import/${r.jobId}`);
    redirect(`/programs/${encodeURIComponent(created.code)}/setup?new=1&e=${encodeURIComponent(`Program created, but the master template could not be read: ${r.error}`)}`);
  }
  redirect(`/programs/${encodeURIComponent(created.code)}/setup?new=1`);
}

// ---------------------------------------------------------------- settings and close
async function managedProgram(code: string) {
  const user = await requireUser();
  const program = await db.program.findUnique({ where: { code } });
  if (!program) throw new Error("Program not found");
  const role = roleIn(user, program.id);
  if (!role || !canManageProgram(role)) throw new Error("Only the Program Manager, Portfolio Manager or Admin can change program settings.");
  return { user, program };
}

export async function saveSettings(form: FormData) {
  const code = String(form.get("program") ?? "");
  const { user, program } = await managedProgram(code);
  const current = new Map((await allSettings(program.id)).map((s) => [s.def.key, s.value]));
  const changed: string[] = [];
  try {
    for (const { def } of await allSettings(program.id)) {
      // unchecked checkboxes are absent from the form; every other type is always posted
      const raw = def.type === "bool" ? form.get(def.key) === "on" : form.get(def.key);
      if (raw == null || (raw === "" && def.type === "number" && def.default === null)) continue;
      const v = await setSetting(program.id, def.key, raw, user.id);
      if (v !== current.get(def.key)) changed.push(`${def.label}: ${String(current.get(def.key) ?? "not set")} → ${String(v)}`);
    }
  } catch (e) {
    redirect(`/programs/${encodeURIComponent(code)}/settings?e=${encodeURIComponent(e instanceof Error ? e.message : "Could not save")}`);
  }
  if (changed.length)
    await audit("SETTINGS_UPDATED", { userId: user.id, entity: "Program", entityId: program.id, summary: `changed program settings: ${changed.join("; ")}`.slice(0, 1000) });
  revalidatePath(`/programs/${code}/settings`);
  redirect(`/programs/${encodeURIComponent(code)}/settings?saved=${changed.length}`);
}

/** Closes a program: its data stays, only its Project Log is purged (Manas 18 Dec). Needs the code typed to confirm. */
export async function closeProgram(form: FormData) {
  const code = String(form.get("program") ?? "");
  const { user, program } = await managedProgram(code);
  if (String(form.get("confirm") ?? "").trim().toUpperCase() !== program.code.toUpperCase())
    redirect(`/programs/${encodeURIComponent(code)}/settings?e=${encodeURIComponent(`Type ${program.code} to confirm closing.`)}`);
  if (program.closedAt) redirect(`/programs/${encodeURIComponent(code)}/settings`);
  // Every resource on it is released (Manas 19 Dec): allocation to 0%, Bench when nothing is left. History keeps the old %.
  const people = await db.resource.findMany({ where: { allocations: { some: { programId: program.id } } }, select: { id: true, name: true, status: true, allocations: { select: { programId: true, pct: true } } } });
  const release = planCloseRelease(people.map((r) => ({ resourceId: r.id, name: r.name, status: r.status, allocations: r.allocations })), program.id);
  // Its open work is closed out (Manas 19 Dec): tasks paused or closed per the program setting, actions/dependencies/tickets closed.
  const mode = closeTasksMode(await getSetting(program.id, "program.closeTasks"));
  let work = null as CloseWorkResult | null;
  await db.$transaction(async (tx) => {
    await tx.program.update({ where: { id: program.id }, data: { closedAt: new Date() } });
    work = await applyCloseWork(tx, await planCloseWork(tx, program.id, mode));
    for (const r of release) {
      await tx.allocation.delete({ where: { resourceId_programId: { resourceId: r.resourceId, programId: program.id } } });
      if (r.toBench) await tx.resource.update({ where: { id: r.resourceId }, data: { status: "BENCH", benchFrom: new Date(), statusNote: `Released: ${program.code} closed` } });
      await tx.staffLog.create({ data: { resourceId: r.resourceId, byId: user.id, what: `Released from ${program.code} (was ${r.pct}%, now 0%): program closed.${r.toBench ? " Now on the bench." : ""}` } });
    }
  }, { timeout: 60_000 });
  const purged = await purgeProjectLog(program.id);
  // kept outside the Project Log on purpose (kind null), so the close itself is still on record
  await db.auditLog.create({ data: { action: "PROGRAM_CLOSED", userId: user.id, entity: "Program", entityId: program.id, detail: { purgedLogRows: purged, released: release.map((r) => ({ resourceId: r.resourceId, name: r.name, pct: r.pct, toBench: r.toBench })), openWork: work ? { mode: work.mode, summary: closeWorkLine(work), counts: work.counts, changes: work.changes } : null } } });
  revalidatePath(`/programs/${code}`);
  revalidatePath("/resources");
  redirect(`/programs/${encodeURIComponent(code)}/settings?closed=${purged}&released=${release.length}&bench=${release.filter((r) => r.toBench).length}&work=${encodeURIComponent(work ? closeWorkLine(work) : "")}`);
}

// ---------------------------------------------------------------- milestones (due date and weight)
export async function saveMilestones(form: FormData) {
  const code = String(form.get("program") ?? "");
  const { user, program } = await managedProgram(code);
  const ms = await db.milestone.findMany({ where: { programId: program.id } });
  const back = (q: string): never => redirect(`/programs/${encodeURIComponent(code)}/milestones?${q}`);
  const changes: { id: string; ref: string | null; data: { due?: Date | null; weightPct?: number | null; manualPct?: number | null; manualPctAt?: Date | null }; text: string[] }[] = [];
  for (const m of ms) {
    const dueRaw = form.get(`due:${m.id}`), wRaw = form.get(`w:${m.id}`), pRaw = form.get(`p:${m.id}`);
    const c: (typeof changes)[number] = { id: m.id, ref: m.ref, data: {}, text: [] };
    if (dueRaw != null) {
      const due = String(dueRaw) ? parseDateInput(String(dueRaw)) : null;
      if (String(dueRaw) && !due) back(`e=${encodeURIComponent(`${m.code}: due date not understood`)}`);
      if ((due?.getTime() ?? null) !== (m.due?.getTime() ?? null)) { c.data.due = due; c.text.push(`due ${m.due ? formatDate(m.due) : "blank"} → ${due ? formatDate(due) : "blank"}`); }
    }
    if (wRaw != null) {
      const w = String(wRaw).trim() === "" ? null : Number(String(wRaw).replace("%", ""));
      if (w != null && (!Number.isFinite(w) || w < 0 || w > 100)) back(`e=${encodeURIComponent(`${m.code}: weight must be 0 to 100`)}`);
      if (w !== (m.weightPct ?? null)) { c.data.weightPct = w; c.text.push(`weight ${m.weightPct ?? "default"}% → ${w ?? "default"}%`); }
    }
    if (pRaw != null) {
      const v = parseManualPct(String(pRaw));
      if (v === undefined) back(`e=${encodeURIComponent(`${m.code}: manual % must be 0 to 100`)}`);
      if (v !== (m.manualPct ?? null)) { c.data.manualPct = v; c.data.manualPctAt = v == null ? null : new Date(); c.text.push(`manual progress ${m.manualPct != null ? `${Math.round(m.manualPct * 100)}%` : "blank"} → ${v != null ? `${Math.round(v * 100)}%` : "blank (task roll-up)"}`); }
    }
    if (c.text.length) changes.push(c);
  }
  await db.$transaction(changes.map((c) => db.milestone.update({ where: { id: c.id }, data: c.data })));
  for (const c of changes) {
    const m = ms.find((x) => x.id === c.id)!;
    await audit("MILESTONE_UPDATED", { userId: user.id, entity: "Milestone", entityId: c.id, programId: program.id, ref: c.ref ?? m.code, summary: `changed milestone ${c.ref ?? m.code}: ${c.text.join(", ")}` });
  }
  revalidatePath(`/programs/${code}/milestones`);
  revalidatePath(`/programs/${code}`);
  back(`saved=${changes.length}`);
}

/** "40", "40%" or "0.4"? Whole percent only: "40" = 40%. Empty = null (back to the task roll-up); undefined = not valid. */
function parseManualPct(raw: string): number | null | undefined {
  const t = raw.trim().replace("%", "");
  if (t === "") return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0 || n > 100) return undefined;
  return Math.round(n * 10) / 1000;
}

/** One milestone's progress from its own page (same rights and log as the Milestones list). */
export async function saveMilestoneProgress(form: FormData) {
  const code = String(form.get("program") ?? "");
  const id = String(form.get("id") ?? "");
  const { user, program } = await managedProgram(code);
  const m = await db.milestone.findFirst({ where: { id, programId: program.id } });
  const back = (q: string): never => redirect(`/programs/${encodeURIComponent(code)}/milestones/${encodeURIComponent(id)}?${q}`);
  if (!m) back(`e=${encodeURIComponent("Milestone not found")}`);
  const v = parseManualPct(String(form.get("pct") ?? ""));
  if (v === undefined) back(`e=${encodeURIComponent("Manual % must be 0 to 100")}`);
  if (v === (m!.manualPct ?? null)) back("saved=0");
  await db.milestone.update({ where: { id }, data: { manualPct: v, manualPctAt: v == null ? null : new Date() } });
  await audit("MILESTONE_UPDATED", { userId: user.id, entity: "Milestone", entityId: id, programId: program.id, ref: m!.ref ?? m!.code, summary: `changed milestone ${m!.ref ?? m!.code}: manual progress ${m!.manualPct != null ? `${Math.round(m!.manualPct * 100)}%` : "blank"} → ${v != null ? `${Math.round(v * 100)}%` : "blank (task roll-up)"}` });
  revalidatePath(`/programs/${code}/milestones`);
  revalidatePath(`/programs/${code}`);
  back("saved=1");
}

/** Custom fields (Manas: at least 10 per program with their own labels). Slot 1..10; empty label removes the field
 *  (values stay on the tasks and come back if the field is added again). Type changes don't convert stored values. */
export async function saveCustomFields(form: FormData) {
  const code = String(form.get("program") ?? "");
  const { user, program } = await managedProgram(code);
  const back = (q: string) => redirect(`/programs/${encodeURIComponent(program.code)}/fields?${q}`);
  const before = new Map((await db.customField.findMany({ where: { programId: program.id } })).map((f) => [f.slot, f]));
  const want: { slot: number; label: string; type: string }[] = [];
  for (let slot = 1; slot <= 10; slot++) {
    const label = String(form.get(`label${slot}`) ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
    const type = String(form.get(`type${slot}`) ?? "text");
    if (label) want.push({ slot, label, type: ["text", "number", "date"].includes(type) ? type : "text" });
  }
  const dup = want.find((f, i) => want.findIndex((g) => g.label.toLowerCase() === f.label.toLowerCase()) !== i);
  if (dup) back(`e=${encodeURIComponent(`"${dup.label}" is used twice. Each field needs its own label.`)}`);
  const changes: string[] = [];
  await db.$transaction(async (tx) => {
    for (let slot = 1; slot <= 10; slot++) {
      const old = before.get(slot); const w = want.find((f) => f.slot === slot);
      if (old && !w) { await tx.customField.delete({ where: { programId_slot: { programId: program.id, slot } } }); changes.push(`removed field ${slot} "${old.label}"`); }
      else if (w && !old) { await tx.customField.create({ data: { programId: program.id, ...w } }); changes.push(`added field ${slot} "${w.label}" (${w.type})`); }
      else if (w && old && (w.label !== old.label || w.type !== old.type)) {
        await tx.customField.update({ where: { programId_slot: { programId: program.id, slot } }, data: { label: w.label, type: w.type } });
        changes.push(`field ${slot}: "${old.label}" (${old.type}) → "${w.label}" (${w.type})`);
      }
    }
  });
  if (changes.length) await audit("CUSTOM_FIELDS_CHANGED", { userId: user.id, entity: "Program", entityId: program.id, programId: program.id, summary: `custom fields: ${changes.join("; ")}`.slice(0, 1000) });
  revalidatePath(`/programs/${program.code}/grid`);
  back(`saved=${changes.length}`);
}

// ---------------------------------------------------------------- program details (rename)
const Details = z.object({
  name: z.string().trim().min(2, "Enter a program name.").max(120),
  newCode: z.string().transform(normCode),
  portfolioId: z.string().min(1, "Choose a portfolio."),
  customer: z.string().trim().max(120).optional(),
  start: z.string().optional(),
  end: z.string().optional(),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Currency: 3 letters, e.g. INR or USD."),
});

/** Rename a program and edit its basics. The project number and every reference (2001-TSK-0042) stay the same;
 *  only the short code in links changes, so old bookmarks to /programs/OLD stop working. */
export async function saveProgramDetails(form: FormData) {
  const code = String(form.get("program") ?? "");
  const { user, program } = await managedProgram(code);
  const page = form.get("from") === "setup" ? "setup" : "settings";
  const setupQ = page === "setup" ? `step=master${form.get("mode") === "wizard" || form.get("mode") === "tabs" ? `&mode=${form.get("mode")}` : ""}&` : "";
  const back = (q: string): never => redirect(`/programs/${encodeURIComponent(program.code)}/${page}?${setupQ}${q}`);
  const r = Details.safeParse(Object.fromEntries(form.entries()));
  if (!r.success) return back(`e=${encodeURIComponent(r.error.issues[0].message)}`);
  const v = r.data;
  const start = v.start ? parseDateInput(v.start) : null;
  const end = v.end ? parseDateInput(v.end) : null;
  if (v.start && !start) return back(`e=${encodeURIComponent("Start date not understood. Try DDMM, e.g. 0104.")}`);
  if (v.end && !end) return back(`e=${encodeURIComponent("End date not understood. Try DDMM, e.g. 3112.")}`);
  if (start && end && end < start) return back(`e=${encodeURIComponent("End date is before the start date.")}`);
  const codeBad = v.newCode !== program.code ? codeFormatError(v.newCode) : null;
  if (codeBad) return back(`e=${encodeURIComponent(codeBad)}`);
  if (v.newCode !== program.code && (await db.program.findUnique({ where: { code: v.newCode } }))) return back(`e=${encodeURIComponent(`Code ${v.newCode} is already used by another program.`)}`);
  let customerId: string | null = null;
  if (v.customer) {
    const c = await db.customer.findFirst({ where: { name: { equals: v.customer, mode: "insensitive" } } });
    customerId = c?.id ?? (await db.customer.create({ data: { id: `cust-${program.number}-${Date.now().toString(36)}`, name: v.customer } })).id;
  }
  const oldCustomer = program.customerId ? (await db.customer.findUnique({ where: { id: program.customerId } }))?.name ?? "" : "";
  const day = (d: Date | null) => (d ? formatDate(d) : "blank");
  const diffs = [
    v.name !== program.name && `name "${program.name}" → "${v.name}"`,
    v.newCode !== program.code && `code ${program.code} → ${v.newCode}`,
    v.portfolioId !== program.portfolioId && `portfolio changed`,
    (v.customer ?? "") !== oldCustomer && `customer "${oldCustomer || "none"}" → "${v.customer || "none"}"`,
    +(program.start ?? 0) !== +(start ?? 0) && `start ${day(program.start)} → ${day(start)}`,
    +(program.end ?? 0) !== +(end ?? 0) && `end ${day(program.end)} → ${day(end)}`,
    v.currency !== program.currency && `currency ${program.currency} → ${v.currency}`,
  ].filter(Boolean) as string[];
  if (!diffs.length) return back("saved=0");
  await db.program.update({ where: { id: program.id }, data: { name: v.name, code: v.newCode, portfolioId: v.portfolioId, customerId, start, end, currency: v.currency } });
  await audit("PROGRAM_UPDATED", { userId: user.id, entity: "Program", entityId: program.id, programId: program.id, ref: String(program.number), summary: `changed program ${program.number}: ${diffs.join(", ")}` });
  revalidatePath("/programs");
  revalidatePath(`/programs/${v.newCode}`);
  const mode = form.get("mode") === "wizard" || form.get("mode") === "tabs" ? `&mode=${form.get("mode")}` : "";
  redirect(`/programs/${encodeURIComponent(v.newCode)}/${page}?${page === "setup" ? `renamed=1&step=master${mode}` : `saved=${diffs.length}`}`);
}
