"use server";
// Clone a program (Admin only, Manas 19 Dec). Copies the setup (streams, modules, milestones, settings, custom fields,
// lifecycles, escalation rules, shared grid views) and, by choice, the plan, the team and the dates.
// Never copied: delivery records (requirements, gaps, risks, dependencies, open items, deliverables, scope), documents,
// meetings, tickets, change requests, timesheets, finance and the Project Log. Nothing in the source program changes.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Prisma, TaskStatus } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { canCloneProgram } from "@/lib/permissions";
import { nextProjectNumber } from "@/lib/refs";
import { parseDateInput } from "@/lib/dates";
import { cloneId, cloneRef, cloneViewConfig, moveDate, parentsFirst, parseCloneOptions, shiftDays } from "@/lib/clone";
import { codeFormatError, freshProgramId, normCode } from "@/lib/programCode";

const Input = z.object({
  name: z.string().trim().min(2, "Enter a program name.").max(120),
  code: z.string().transform(normCode).superRefine((c, ctx) => { const m = codeFormatError(c); if (m) ctx.addIssue({ code: "custom", message: m }); }),
  digit: z.coerce.number().int().min(1).max(9),
  customer: z.string().trim().max(120).optional(),
  start: z.string().optional(),
});

const json = (v: unknown) => (v == null ? undefined : (v as Prisma.InputJsonValue));

export async function cloneProgram(form: FormData) {
  const user = await requireUser();
  const sourceCode = String(form.get("program") ?? "");
  if (!canCloneProgram(user.orgRole)) throw new Error("Only an Admin can clone a program.");
  const src = await db.program.findUnique({ where: { code: sourceCode } });
  if (!src) throw new Error("Program not found");
  const raw = Object.fromEntries(form.entries());
  const back = (e: string): never => {
    const q = new URLSearchParams({ e, name: String(raw.name ?? ""), code: String(raw.code ?? "") });
    redirect(`/programs/${encodeURIComponent(src.code)}/clone?${q}`);
  };
  const r = Input.safeParse(raw);
  if (!r.success) return back(r.error.issues[0].message);
  const v = r.data;
  const opt = parseCloneOptions((k) => (form.get(k) == null ? null : String(form.get(k))));
  const newStart = v.start ? parseDateInput(v.start) : null;
  if (v.start && !newStart) return back("Start date not understood. Try DDMM, e.g. 0104.");

  let created: { id: string; code: string; number: number; tasks: number };
  try {
    created = await db.$transaction(
      async (tx) => {
        if (await tx.program.findUnique({ where: { code: v.code } })) throw new Error(`Code ${v.code} is already used.`);
        const taken = (await tx.program.findMany({ select: { number: true } })).map((p) => p.number);
        const number = nextProjectNumber(v.digit, taken);
        const pid = await freshProgramId(tx, v.code);
        const id = (x: string) => cloneId(src.id, pid, x);
        const ref = (x: string | null) => cloneRef(src.number, number, x);

        const streams = await tx.stream.findMany({ where: { programId: src.id } });
        const modules = await tx.module.findMany({ where: { stream: { programId: src.id } } });
        const milestones = await tx.milestone.findMany({ where: { programId: src.id } });
        const tasks = opt.tasks
          ? await tx.task.findMany({ where: { module: { stream: { programId: src.id } } }, include: { assignees: true, waitsOn: true, links: true }, orderBy: { sortOrder: "asc" } })
          : [];

        // Dates move by the gap between the source start (or its first planned date) and the new start.
        const firstPlanned = tasks.reduce<Date | null>((m, t) => (t.plannedStart && (!m || t.plannedStart < m) ? t.plannedStart : m), null);
        const days = opt.dates === "shift" ? shiftDays(src.start ?? firstPlanned, newStart) : 0;
        const mv = (d: Date | null) => moveDate(d, opt.dates, days);

        let customerId = src.customerId;
        if (v.customer !== undefined) {
          if (!v.customer) customerId = null;
          else {
            const c = await tx.customer.findFirst({ where: { name: { equals: v.customer, mode: "insensitive" } } });
            customerId = c?.id ?? (await tx.customer.create({ data: { id: `cust-${number}`, name: v.customer } })).id;
          }
        }

        await tx.program.create({
          data: {
            id: pid, number, code: v.code, name: v.name, type: v.digit === 3 ? "AMS" : src.type, portfolioId: src.portfolioId, customerId,
            start: newStart ?? (opt.dates === "clear" ? null : src.start), end: mv(src.end),
            contractValue: src.contractValue, currency: src.currency, ragGreen: src.ragGreen, ragAmber: src.ragAmber,
          },
        });

        // ---- setup
        if (streams.length) await tx.stream.createMany({ data: streams.map((s) => ({ id: id(s.id), programId: pid, name: s.name, weightPct: s.weightPct })) });
        if (modules.length)
          await tx.module.createMany({ data: modules.map((m) => ({ id: id(m.id), streamId: id(m.streamId), code: m.code, name: m.name, weightPct: m.weightPct, leadId: opt.team ? m.leadId : null })) });
        if (milestones.length)
          await tx.milestone.createMany({
            data: milestones.map((m) => ({
              id: id(m.id), programId: pid, streamId: m.streamId ? id(m.streamId) : null, code: m.code, name: m.name, due: mv(m.due),
              value: m.value, weightPct: m.weightPct, status: opt.resetProgress ? null : m.status, ref: ref(m.ref),
            })),
          });
        const [settings, fields, lifecycles, escalations, views] = await Promise.all([
          tx.programSetting.findMany({ where: { programId: src.id } }),
          tx.customField.findMany({ where: { programId: src.id } }),
          tx.lifecycle.findMany({ where: { programId: src.id } }),
          tx.escalationRule.findMany({ where: { programId: src.id } }),
          tx.gridView.findMany({ where: { programId: src.id, shared: true } }),
        ]);
        if (settings.length) await tx.programSetting.createMany({ data: settings.map((s) => ({ programId: pid, key: s.key, value: s.value as Prisma.InputJsonValue, updatedById: user.id })) });
        if (fields.length) await tx.customField.createMany({ data: fields.map((f) => ({ programId: pid, slot: f.slot, label: f.label, type: f.type })) });
        if (lifecycles.length) await tx.lifecycle.createMany({ data: lifecycles.map((l) => ({ programId: pid, itemType: l.itemType, steps: l.steps as Prisma.InputJsonValue })) });
        if (escalations.length) await tx.escalationRule.createMany({ data: escalations.map((e) => ({ programId: pid, level: e.level, daysLate: e.daysLate, notify: e.notify, enabled: e.enabled })) });
        if (views.length)
          await tx.gridView.createMany({ data: views.map((g) => ({ programId: pid, ownerId: user.id, name: g.name, shared: true, config: cloneViewConfig(src.id, pid, g.config) as Prisma.InputJsonValue })) });

        // ---- team: the people and their roles; the cloner is always in as Program Manager if not org-wide
        const members = opt.team ? await tx.membership.findMany({ where: { programId: src.id } }) : [];
        if (members.length) await tx.membership.createMany({ data: members.map((m) => ({ userId: m.userId, programId: pid, role: m.role })), skipDuplicates: true });

        // ---- plan
        const reset = opt.resetProgress;
        for (const batch of parentsFirst(tasks)) {
          const data: Prisma.TaskCreateManyInput[] = batch.map((t) => ({
            id: id(t.id), ref: ref(t.ref), parentId: t.parentId ? id(t.parentId) : null, depth: t.depth, moduleId: id(t.moduleId),
            milestoneId: t.milestoneId ? id(t.milestoneId) : null, kind: t.kind, itemType: t.itemType,
            lifecycleStep: reset ? null : t.lifecycleStep, activityCode: t.activityCode, sourceStatus: reset ? null : t.sourceStatus,
            coOwnerId: opt.assignees ? t.coOwnerId : null, ownerId: opt.assignees ? t.ownerId : null, ownerName: opt.assignees ? t.ownerName : null,
            title: t.title, detail: t.detail, side: t.side, plannedStart: mv(t.plannedStart), plannedEnd: mv(t.plannedEnd),
            actualStart: reset ? null : mv(t.actualStart), actualEnd: reset ? null : mv(t.actualEnd), effortDays: t.effortDays,
            pctComplete: reset ? 0 : t.pctComplete, status: (reset ? "NOT_STARTED" : t.status) as TaskStatus, sortOrder: t.sortOrder, custom: json(t.custom),
          }));
          for (let i = 0; i < data.length; i += 1000) await tx.task.createMany({ data: data.slice(i, i + 1000) });
        }
        if (tasks.length) {
          const inPlan = new Set(tasks.map((t) => t.id));
          const placeOk = (type: string, place: string) =>
            (type === "MODULE" && modules.some((m) => m.id === place)) || (type === "MILESTONE" && milestones.some((m) => m.id === place)) || (type === "PROGRAM" && place === src.id);
          const assignees = opt.assignees ? tasks.flatMap((t) => t.assignees.map((a) => ({ taskId: id(t.id), userId: a.userId }))) : [];
          const deps = tasks.flatMap((t) => t.waitsOn.filter((d) => inPlan.has(d.blockerId)).map((d) => ({ taskId: id(t.id), blockerId: id(d.blockerId), autoComplete: d.autoComplete, createdById: user.id })));
          const links = tasks.flatMap((t) =>
            t.links.filter((l) => placeOk(l.placeType, l.placeId)).map((l) => ({ taskId: id(t.id), placeType: l.placeType, placeId: l.placeType === "PROGRAM" ? pid : id(l.placeId) })),
          );
          for (let i = 0; i < assignees.length; i += 1000) await tx.taskAssignee.createMany({ data: assignees.slice(i, i + 1000), skipDuplicates: true });
          for (let i = 0; i < deps.length; i += 1000) await tx.taskDependency.createMany({ data: deps.slice(i, i + 1000), skipDuplicates: true });
          for (let i = 0; i < links.length; i += 1000) await tx.taskLink.createMany({ data: links.slice(i, i + 1000), skipDuplicates: true });
          // Task numbers carry on from where the source stands, so the copied refs are never handed out again.
          const seq = await tx.sequence.findUnique({ where: { programId_code: { programId: src.id, code: "TSK" } } });
          if (seq) await tx.sequence.create({ data: { programId: pid, code: "TSK", next: seq.next } });
        }
        return { id: pid, code: v.code, number, tasks: tasks.length };
      },
      { timeout: 120_000, maxWait: 10_000 },
    );
  } catch (e) {
    return back(e instanceof Error && !/prisma|invocation|constraint/i.test(e.message) ? e.message : "The program could not be cloned. Try another short code.");
  }
  const what = [opt.tasks ? `${created.tasks} tasks` : "setup only", opt.team ? "team" : "no team", `dates ${opt.dates === "shift" ? "shifted" : opt.dates === "keep" ? "kept" : "cleared"}`, opt.resetProgress ? "progress reset" : "progress kept"];
  await audit("PROGRAM_CREATED", {
    userId: user.id, entity: "Program", entityId: created.id, programId: created.id, ref: String(created.number),
    summary: `created program ${created.number} ${created.code} as a clone of ${src.number} ${src.code} (${what.join(", ")})`,
    detail: { clonedFrom: src.id, number: created.number, code: created.code, options: opt },
  });
  revalidatePath("/programs");
  redirect(`/programs/${encodeURIComponent(created.code)}?cloned=${encodeURIComponent(src.code)}`);
}
