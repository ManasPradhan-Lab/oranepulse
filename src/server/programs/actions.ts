"use server";
// Create a program shell (number, code, portfolio, customer). Its plan comes from Import Plan or the grid.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { canCreateProgram, canManageProgram, isOrgWide, roleIn } from "@/lib/permissions";
import { allSettings, setSetting } from "@/lib/settings";
import { purgeProjectLog } from "@/lib/projectLog";
import { nextProjectNumber } from "@/lib/refs";
import { parseDateInput } from "@/lib/dates";

const Input = z.object({
  name: z.string().trim().min(2, "Enter a program name.").max(120),
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9-]{1,19}$/, "Code: 2-20 letters, digits or dashes, e.g. EEP or FMCG-S4."),
  digit: z.coerce.number().int().min(1).max(9),
  portfolioId: z.string().min(1, "Choose a portfolio."),
  customer: z.string().trim().max(120).optional(),
  start: z.string().optional(),
  end: z.string().optional(),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).default("USD"),
});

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
          id: `PG-${v.code}`, number, code: v.code, name: v.name, type: v.digit === 3 ? "AMS" : "PROJECT",
          portfolioId: v.portfolioId, customerId, start, end, currency: v.currency,
        },
      });
      if (!isOrgWide(user.orgRole)) await tx.membership.create({ data: { userId: user.id, programId: p.id, role: "PROGRAM_MGR" } });
      return p;
    });
  } catch (e) {
    return back(e instanceof Error ? e.message : "The program could not be created.");
  }
  await audit("PROGRAM_CREATED", { userId: user.id, entity: "Program", entityId: created.id, ref: String(created.number), summary: `created program ${created.number} ${created.code}`, detail: { number: created.number, code: created.code } });
  revalidatePath("/programs");
  redirect(`/programs/${encodeURIComponent(created.code)}/import?new=1`);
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
  await db.program.update({ where: { id: program.id }, data: { closedAt: new Date() } });
  const purged = await purgeProjectLog(program.id);
  // kept outside the Project Log on purpose (kind null), so the close itself is still on record
  await db.auditLog.create({ data: { action: "PROGRAM_CLOSED", userId: user.id, entity: "Program", entityId: program.id, detail: { purgedLogRows: purged } } });
  revalidatePath(`/programs/${code}`);
  redirect(`/programs/${encodeURIComponent(code)}/settings?closed=${purged}`);
}
