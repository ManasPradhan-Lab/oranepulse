"use server";
// Create a program shell (number, code, portfolio, customer). Its plan comes from Import Plan or the grid.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { canCreateProgram, isOrgWide } from "@/lib/permissions";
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
  await audit("program.create", { userId: user.id, entity: "Program", entityId: created.id, detail: { number: created.number, code: created.code } });
  revalidatePath("/programs");
  redirect(`/programs/${encodeURIComponent(created.code)}/import?new=1`);
}
