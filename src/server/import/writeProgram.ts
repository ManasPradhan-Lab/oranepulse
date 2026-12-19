import "server-only";
// Saves a ParsedProgram into one program. Re-import safe: every imported record has a stable id built from the program
// and the workbook's own key (sheet row number, Gap code, dependency number...), so a second upload of an updated
// workbook updates the same rows, keeps their reference numbers, and adds new ones with new numbers.
// Workbook values win for the fields the workbook holds; rows that are no longer in the workbook are left alone and counted.
import type { Prisma, TaskStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { ownerShown, splitOwners } from "@/lib/assignees";
import { formatRef, milestoneRef, reserveRefs } from "@/lib/refs";
import type { ParsedProgram } from "./eepWorkbook";
import { isPlaceholder } from "@/lib/personSync";
import { ensureOpenSeats, type Seat } from "@/server/people/openSeats";

const day = (s: string | null | undefined) => (s ? new Date(s + "T00:00:00Z") : null);

export type WriteResult = {
  created: Record<string, number>;
  updated: Record<string, number>;
  notInWorkbook: number;
  ms: number;
  /** Team sheet result (task template), filled by the import action. */
  team?: { added: number; skipped: string[] };
  /** Master template: Program sheet and Resources sheet results. */
  program?: { changed: number; skipped: string[] };
  people?: { added: number; allocated: number; skipped: string[]; requests?: string[] };
};

export async function writeProgram(programId: string, p: ParsedProgram, userId?: string): Promise<WriteResult> {
  const t0 = Date.now();
  const created: Record<string, number> = {};
  const updated: Record<string, number> = {};
  const bump = (o: Record<string, number>, k: string, n = 1) => { o[k] = (o[k] ?? 0) + n; };

  const result = await db.$transaction(async (tx) => {
    const program = await tx.program.findUniqueOrThrow({ where: { id: programId } });
    const pid = program.id;
    const no = program.number;
    const tpl = p.origin === "TEMPLATE"; // template / export: don't overwrite what the file doesn't carry
    if (!tpl) await tx.program.update({ where: { id: pid }, data: { reportDate: day(p.reportDate) ?? program.reportDate, ragGreen: p.ragGreen, ragAmber: p.ragAmber } });

    // ------------------------------------------------------------ streams and modules (matched by name / code within the program)
    const streamId = new Map<string, string>();
    for (const s of p.streams) {
      // A Pulse ID (export) wins, so a renamed stream updates instead of adding one; ids are checked against pid.
      const found = (s.id ? await tx.stream.findFirst({ where: { programId: pid, id: s.id } }) : null)
        ?? await tx.stream.findFirst({ where: { programId: pid, OR: [{ id: `${pid}.ST-${s.key}` }, { name: s.name }] } });
      const row = found
        ? await tx.stream.update({ where: { id: found.id }, data: { name: s.name, weightPct: s.weightPct, ...(s.description ? { description: s.description } : {}) } })
        : await tx.stream.create({ data: { id: `${pid}.ST-${s.key}`, programId: pid, name: s.name, weightPct: s.weightPct, description: s.description ?? null } });
      bump(found ? updated : created, "streams");
      streamId.set(s.key, row.id);
    }
    const moduleId = new Map<string, string>();
    for (const m of p.modules) {
      const found = (m.id ? await tx.module.findFirst({ where: { id: m.id, stream: { programId: pid } } }) : null)
        ?? await tx.module.findFirst({ where: { code: m.code, stream: { programId: pid } } });
      const lead = m.leadEmail ? await tx.user.findUnique({ where: { email: m.leadEmail.toLowerCase() }, select: { id: true } })
        : m.leadName ? await tx.user.findFirst({ where: { name: { equals: m.leadName, mode: "insensitive" }, active: true }, select: { id: true } }) : null;
      const data = { name: m.name, weightPct: m.weightPct, streamId: streamId.get(m.streamKey)!, ...(lead ? { leadId: lead.id } : {}) };
      const row = found
        ? await tx.module.update({ where: { id: found.id }, data: { ...data, code: m.code } })
        : await tx.module.create({ data: { id: `${pid}.MOD-${m.code}`, code: m.code, ...data } });
      bump(found ? updated : created, "modules");
      moduleId.set(m.code, row.id);
    }
    // sub-modules (Parent Module Code): same stream, no loops; a blank parent leaves an existing one alone
    for (const m of p.modules) {
      if (!m.parentCode) continue;
      const me = moduleId.get(m.code)!;
      const par = moduleId.get(m.parentCode) ?? (await tx.module.findFirst({ where: { code: m.parentCode, stream: { programId: pid } }, select: { id: true } }))?.id;
      if (!par || par === me) continue;
      const [a, b] = await Promise.all([tx.module.findUnique({ where: { id: me } }), tx.module.findUnique({ where: { id: par } })]);
      if (!a || !b || a.streamId !== b.streamId) continue;
      let up: string | null = b.parentId, loop = false;
      for (let k = 0; up && k < 50; k++) { if (up === me) { loop = true; break; } up = (await tx.module.findUnique({ where: { id: up }, select: { parentId: true } }))?.parentId ?? null; }
      if (!loop) await tx.module.update({ where: { id: me }, data: { parentId: par } });
    }

    // ------------------------------------------------------------ milestones
    const msId = new Map<string, string>(); // `${streamKey}|${code}`
    for (const m of p.milestones) {
      const sid = m.streamKey ? streamId.get(m.streamKey) ?? null : null;
      const mid = m.moduleCode ? moduleId.get(m.moduleCode) ?? null : null;
      const found = (m.id ? await tx.milestone.findFirst({ where: { programId: pid, id: m.id } }) : null)
        ?? await tx.milestone.findFirst({ where: { programId: pid, streamId: sid, code: m.code, moduleId: mid } });
      const data = {
        name: m.name, due: day(m.due) ?? found?.due ?? null, start: day(m.start ?? null) ?? found?.start ?? null, moduleId: mid ?? found?.moduleId ?? null,
        ...(m.value != null ? { value: m.value } : {}), ...(m.weightPct != null ? { weightPct: m.weightPct } : {}),
      };
      const row = found
        ? await tx.milestone.update({ where: { id: found.id }, data: m.id ? { ...data, code: m.code, streamId: sid } : data })
        : await tx.milestone.create({ data: { id: `${pid}.MS-${m.streamKey ?? "ALL"}${m.moduleCode ? `-${m.moduleCode}` : ""}-${m.code}`, ref: milestoneRef(no, m.moduleCode ? `${m.streamKey}-${m.moduleCode}` : m.streamKey, m.code), programId: pid, streamId: sid, code: m.code, ...data } });
      bump(found ? updated : created, "milestones");
      if (!m.moduleCode) msId.set(`${m.streamKey}|${m.code}`, row.id);
      if (m.moduleCode) msId.set(`mod:${m.moduleCode}|${m.code}`, row.id);
    }
    const streamOfModule = new Map(p.modules.map((m) => [m.code, m.streamKey]));
    // A task's milestone: its stream's milestone with that code, else a whole-program one (Milestones sheet, Stream blank).
    const milestoneFor = (moduleCode: string, code: string | null) => (code ? msId.get(`mod:${moduleCode}|${code}`) ?? msId.get(`${streamOfModule.get(moduleCode)}|${code}`) ?? msId.get(`null|${code}`) ?? null : null);

    // ------------------------------------------------------------ program settings: custom field labels, lifecycle
    // Custom fields are matched by label to the program's own slots (set in Custom Fields); a new label takes the
    // first free slot; past 10 the column is skipped. Task values are re-keyed to the program's slots below.
    const haveFields = await tx.customField.findMany({ where: { programId: pid } });
    const slotOf = new Map<string, string>();
    for (const f of p.customFields) {
      const hit = haveFields.find((h) => h.label.toLowerCase() === f.label.toLowerCase());
      if (hit) { slotOf.set(String(f.slot), String(hit.slot)); continue; }
      const free = Array.from({ length: 10 }, (_, i) => i + 1).find((n) => !haveFields.some((h) => h.slot === n));
      if (!free) continue;
      const made = await tx.customField.create({ data: { programId: pid, slot: free, label: f.label, type: f.type } });
      haveFields.push(made); slotOf.set(String(f.slot), String(free));
    }
    const remap = (c: Record<string, string>) => Object.fromEntries(Object.entries(c).flatMap(([k, v]) => (slotOf.has(k) ? [[slotOf.get(k)!, v]] : [])));
    if (p.lifecycle)
      await tx.lifecycle.upsert({
        where: { programId_itemType: { programId: pid, itemType: p.lifecycle.itemType } },
        update: { steps: p.lifecycle.steps }, create: { programId: pid, itemType: p.lifecycle.itemType, steps: p.lifecycle.steps },
      });

    // ------------------------------------------------------------ FRDs and Gaps
    const frdId = new Map<string, string>();
    for (const code of new Set(p.gaps.map((g) => g.moduleCode))) {
      const mid = moduleId.get(code)!;
      const found = await tx.frd.findFirst({ where: { moduleId: mid } });
      const row = found ?? (await tx.frd.create({ data: { id: `${pid}.FRD-${code}`, moduleId: mid, title: `${code} Functional Requirements (FRD)` } }));
      frdId.set(code, row.id);
    }
    const gapId = new Map<string, string>();
    const existingGaps = await tx.gap.findMany({ where: { frd: { module: { stream: { programId: pid } } } }, select: { id: true, gapCode: true } });
    const gapByCode = new Map(existingGaps.map((g) => [g.gapCode, g.id]));
    for (const g of p.gaps) {
      const data = {
        frdId: frdId.get(g.moduleCode)!, title: g.title ?? g.gapCode, stage: g.stage, owner: g.owner, sourceStatus: g.sourceStatus, gapType: g.gapType,
        deliveredBy: g.deliveredBy, due: day(g.due), milestoneId: g.milestone ? msId.get(`${g.milestone.streamKey}|${g.milestone.code}`) ?? null : null,
      };
      const id = gapByCode.get(g.gapCode);
      if (id && tpl) { bump(updated, "gaps", 0); gapId.set(g.gapCode, id); continue; } // template rows carry only the code: keep the gap as it is
      if (id) { await tx.gap.update({ where: { id }, data }); bump(updated, "gaps"); gapId.set(g.gapCode, id); }
      else {
        const row = await tx.gap.create({ data: { id: `${pid}.GAP-${g.gapCode}`, gapCode: g.gapCode, ...data } });
        bump(created, "gaps"); gapId.set(g.gapCode, row.id);
      }
    }

    // ------------------------------------------------------------ tasks: parents before children, new ones numbered in one block
    // A row's id: its Pulse ID (export, checked at upload) or program + workbook key. Ids are only ever looked up inside pid.
    const byKey = new Map(p.tasks.map((t) => [t.key, t]));
    const tid = (key: string) => byKey.get(key)?.id ?? `${pid}.${key}`;
    const ids = p.tasks.map((t) => tid(t.key));
    const inProgram = { module: { stream: { programId: pid } } };
    const have = await tx.task.findMany({ where: { id: { in: ids } }, select: { id: true, custom: true, ownerName: true, kind: true, depth: true, owner: { select: { name: true } }, module: { select: { stream: { select: { programId: true } } } } } });
    if (have.some((t) => t.module.stream.programId !== pid)) throw new Error("The file names a task of another program. Upload it again so the IDs are checked.");
    const existing = new Map(have.map((t) => [t.id, t.custom]));
    const before = new Map(have.map((t) => [t.id, t]));
    // Parents outside the file (Parent ID of a task not in it): their depth places the row.
    const outside = [...new Set(p.tasks.map((t) => (!t.parentKey || !byKey.has(t.parentKey) ? t.parentId : null)).filter((x): x is string => !!x))];
    const outsideDepth = new Map((await tx.task.findMany({ where: { id: { in: outside }, ...inProgram }, select: { id: true, depth: true } })).map((x) => [x.id, x.depth]));
    const fresh = p.tasks.filter((t) => !existing.has(tid(t.key)));
    const freshTasks = fresh.filter((t) => t.kind === "TASK").length;
    let nextNo = await reserveRefs(tx, pid, "TSK", freshTasks);
    const depthOf = new Map<string, number>();
    const depth = (k: string): number => {
      if (depthOf.has(k)) return depthOf.get(k)!;
      const t = byKey.get(k)!;
      const v = t.parentKey && byKey.has(t.parentKey) ? 1 + depth(t.parentKey) : t.parentId && outsideDepth.has(t.parentId) ? 1 + outsideDepth.get(t.parentId)! : 0;
      depthOf.set(k, v);
      return v;
    };
    const rowData = (t: ParsedProgram["tasks"][number]) => ({
      parentId: t.parentKey && byKey.has(t.parentKey) ? tid(t.parentKey) : t.parentId && outsideDepth.has(t.parentId) ? t.parentId : null,
      depth: Math.min(depth(t.key), 2), moduleId: moduleId.get(t.moduleCode)!, milestoneId: milestoneFor(t.moduleCode, t.milestoneCode),
      kind: t.kind, itemType: t.itemType, lifecycleStep: t.lifecycleStep, activityCode: t.activityCode, sourceStatus: t.sourceStatus,
      title: t.title, detail: t.detail, ownerName: t.ownerName,
      plannedStart: day(t.plannedStart), plannedEnd: day(t.plannedEnd), actualStart: day(t.actualStart), actualEnd: day(t.actualEnd),
      pctComplete: t.pct, status: t.status as TaskStatus, custom: Object.keys(t.custom).length ? remap(t.custom) : undefined,
    });
    // Rows keep the workbook's order (sections above their rows), whatever their S.No.
    const position = new Map(p.tasks.map((t, i) => [t.key, i]));
    const levels = [...new Set(fresh.map((t) => depth(t.key)))].sort();
    for (const lvl of levels) {
      const batch = fresh.filter((t) => depth(t.key) === lvl).map((t) => ({
        id: tid(t.key), ref: t.kind === "TASK" ? formatRef(no, "TSK", nextNo++) : null, ...rowData(t), sortOrder: position.get(t.key)!,
      }));
      for (let i = 0; i < batch.length; i += 1000) await tx.task.createMany({ data: batch.slice(i, i + 1000) });
    }
    bump(created, "tasks", fresh.length);
    for (const t of p.tasks) {
      if (!existing.has(tid(t.key))) continue;
      // Re-import keeps custom values typed in Pulse for fields the file doesn't carry.
      const d = rowData(t); const old = existing.get(tid(t.key));
      const custom = d.custom ? { ...(old && typeof old === "object" && !Array.isArray(old) ? (old as Record<string, unknown>) : {}), ...d.custom } : undefined;
      // Template / export rows keep what the file has no column for (row type, item type, lifecycle step, EEP codes).
      const { kind, itemType, lifecycleStep, activityCode, sourceStatus, ...shared } = d;
      const data = tpl ? shared : { ...shared, kind, itemType, lifecycleStep, activityCode, sourceStatus };
      await tx.task.update({ where: { id: tid(t.key) }, data: { ...data, custom: custom as Prisma.InputJsonValue | undefined, sortOrder: position.get(t.key)! } });
      bump(updated, "tasks");
    }
    // Gap links follow the workbook.
    await tx.taskGap.deleteMany({ where: { taskId: { in: ids } } });
    const links = p.tasks.flatMap((t) => [...new Set(t.gapCodes)].filter((c) => gapId.has(c)).map((c) => ({ taskId: tid(t.key), gapId: gapId.get(c)! })));
    for (let i = 0; i < links.length; i += 1000) await tx.taskGap.createMany({ data: links.slice(i, i + 1000), skipDuplicates: true });
    const notInWorkbook = await tx.task.count({ where: { module: { stream: { programId: pid } }, id: { notIn: ids } } });

    // ------------------------------------------------------------ assignees: "Umar / Sugandha" assigns both (Manas, 18 Dec)
    {
      const users = await tx.user.findMany({ where: { active: true }, select: { id: true, name: true } });
      const byName = new Map(users.map((u) => [u.name.toLowerCase(), u.id]));
      const rows: { taskId: string; userId: string }[] = [];
      const lead = new Map<string, string>();
      // Template / export rows whose owner didn't change keep their assignees and lead as set in Pulse.
      const ownerSame = (t: ParsedProgram["tasks"][number]) => {
        const b = before.get(tid(t.key));
        return !!b && (ownerShown(b.ownerName, b.owner?.name) ?? "").trim().toLowerCase() === (t.ownerName ?? "").trim().toLowerCase();
      };
      const touched = p.tasks.filter((t) => !(tpl && ownerSame(t)));
      for (const t of touched) {
        if (t.kind !== "TASK") continue;
        const who = splitOwners(t.ownerName).map((n) => byName.get(n.toLowerCase())).filter((x): x is string => !!x);
        if (who[0]) lead.set(tid(t.key), who[0]);
        for (const u of new Set(who)) rows.push({ taskId: tid(t.key), userId: u });
      }
      await tx.taskAssignee.deleteMany({ where: { taskId: { in: touched.map((t) => tid(t.key)) } } });
      if (rows.length) await tx.taskAssignee.createMany({ data: rows, skipDuplicates: true });
      for (const [taskId, userId] of lead) await tx.task.updateMany({ where: { id: taskId, ownerId: null }, data: { ownerId: userId } });
      // An owner changed in the file moves the lead too (the EEP workbook keeps filling only empty leads, as before).
      if (tpl) for (const t of touched) if (before.has(tid(t.key)) && t.kind === "TASK") await tx.task.update({ where: { id: tid(t.key) }, data: { ownerId: lead.get(tid(t.key)) ?? null } });
    }

    // ------------------------------------------------------------ dependencies and risks (numbered)
    const depIds = p.dependencies.map((x) => `${pid}.DEP-${x.no}`);
    const depHave = new Set((await tx.dependency.findMany({ where: { id: { in: depIds } }, select: { id: true } })).map((x) => x.id));
    let depNo = await reserveRefs(tx, pid, "DEP", p.dependencies.filter((x) => !depHave.has(`${pid}.DEP-${x.no}`)).length);
    for (const x of p.dependencies) {
      const id = `${pid}.DEP-${x.no}`;
      const data = {
        stream: x.stream, module: x.module, description: x.description, itemsCovered: x.itemsCovered, linkedGapCodes: x.linkedGapCodes, requestType: x.requestType,
        ownerSide: "CUSTOMER", owner: x.customerOwner ?? x.internalOwner, internalOwner: x.internalOwner, customerOwner: x.customerOwner,
        raisedOn: day(x.raisedOn), status: x.status, log: x.log,
      };
      if (depHave.has(id)) { await tx.dependency.update({ where: { id }, data }); bump(updated, "dependencies"); }
      else { await tx.dependency.create({ data: { id, ref: formatRef(no, "DEP", depNo++), programId: pid, ...data } }); bump(created, "dependencies"); }
    }
    const rskIds = p.risks.map((x) => `${pid}.RSK-${x.no}`);
    const rskHave = new Set((await tx.risk.findMany({ where: { id: { in: rskIds } }, select: { id: true } })).map((x) => x.id));
    let rskNo = await reserveRefs(tx, pid, "RSK", p.risks.filter((x) => !rskHave.has(`${pid}.RSK-${x.no}`)).length);
    for (const x of p.risks) {
      const id = `${pid}.RSK-${x.no}`;
      const data = { area: x.area, module: x.module, title: x.title, severity: x.severity, impact: x.impact, mitigation: x.mitigation, ownerName: x.ownerName, status: x.status };
      if (rskHave.has(id)) { await tx.risk.update({ where: { id }, data }); bump(updated, "risks"); }
      else { await tx.risk.create({ data: { id, ref: formatRef(no, "RSK", rskNo++), programId: pid, ...data } }); bump(created, "risks"); }
    }

    // ------------------------------------------------------------ decisions, deliverables, scope (keyed by their workbook ids)
    for (const x of p.openItems) {
      const id = `${pid}.${x.key}`;
      const data = { area: x.area, title: x.title, impact: x.impact, owner: x.owner, neededBy: x.neededBy, linkedGapCode: x.linkedGapCode, status: x.status };
      const had = await tx.openItem.findUnique({ where: { id }, select: { id: true } });
      await tx.openItem.upsert({ where: { id }, update: data, create: { id, programId: pid, ...data } });
      bump(had ? updated : created, "openItems");
    }
    for (const x of p.deliverables) {
      const id = `${pid}.${x.key}`;
      const sid = x.streamKey ? streamId.get(x.streamKey) ?? null : null;
      const data = {
        streamId: sid, milestoneId: x.streamKey && x.milestoneCode ? msId.get(`${x.streamKey}|${x.milestoneCode}`) ?? null : null,
        title: x.title, planLink: x.planLink, buildStatus: x.buildStatus, customerSignoff: x.customerSignoff, evidence: x.evidence,
      };
      const had = await tx.deliverable.findUnique({ where: { id }, select: { id: true } });
      await tx.deliverable.upsert({ where: { id }, update: data, create: { id, ...data } });
      bump(had ? updated : created, "deliverables");
    }
    const scIds = p.scopeItems.map((x) => `${pid}.${x.key}`);
    const scHave = new Set((await tx.scopeItem.findMany({ where: { id: { in: scIds } }, select: { id: true } })).map((x) => x.id));
    const scData = (x: ParsedProgram["scopeItems"][number]) => ({
      moduleId: moduleId.get(x.moduleCode)!, processArea: x.processArea, processCode: x.processCode, title: x.title, detail: x.detail, type: x.type,
      ownerName: x.ownerName, source: x.source, status: x.status,
    });
    const scNew = p.scopeItems.filter((x) => !scHave.has(`${pid}.${x.key}`)).map((x) => ({ id: `${pid}.${x.key}`, ...scData(x) }));
    for (let i = 0; i < scNew.length; i += 1000) await tx.scopeItem.createMany({ data: scNew.slice(i, i + 1000) });
    bump(created, "scopeItems", scNew.length);
    for (const x of p.scopeItems) if (scHave.has(`${pid}.${x.key}`)) { await tx.scopeItem.update({ where: { id: `${pid}.${x.key}` }, data: scData(x) }); bump(updated, "scopeItems"); }

    // ------------------------------------------------------------ resources (people are org-wide: matched by name) and allocation
    const seats: Seat[] = [];
    for (const r of p.resources) {
      // An "Open Position" row is a vacancy, not a person: it becomes an open Resource Request below (Manas, 19 Dec).
      if (isPlaceholder(r.name)) { seats.push({ designation: r.designation, pct: r.allocationPct }); continue; }
      const found = await tx.resource.findFirst({ where: { name: { equals: r.name, mode: "insensitive" } } });
      const res = found ?? (await tx.resource.create({
        data: { id: `RES-${r.name.toUpperCase().replace(/[^A-Z0-9]+/g, "-").slice(0, 40)}-${Math.random().toString(36).slice(2, 6)}`, name: r.name, resourceType: r.resourceType, designation: r.designation, location: r.location },
      }));
      bump(found ? updated : created, "resources");
      if (r.allocationPct !== null)
        await tx.allocation.upsert({
          where: { resourceId_programId: { resourceId: res.id, programId: pid } },
          update: { pct: r.allocationPct }, create: { resourceId: res.id, programId: pid, pct: r.allocationPct },
        });
    }
    if (seats.length) bump(created, "openRequests", (await ensureOpenSeats(tx, pid, seats, userId)).length);
    return { notInWorkbook };
  }, { timeout: 600_000, maxWait: 20_000 });

  return { created, updated, notInWorkbook: result.notInWorkbook, ms: Date.now() - t0 };
}
