import "server-only";
// Saves a ParsedProgram into one program. Re-import safe: every imported record has a stable id built from the program
// and the workbook's own key (sheet row number, Gap code, dependency number...), so a second upload of an updated
// workbook updates the same rows, keeps their reference numbers, and adds new ones with new numbers.
// Workbook values win for the fields the workbook holds; rows that are no longer in the workbook are left alone and counted.
import type { TaskStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { formatRef, milestoneRef, reserveRefs } from "@/lib/refs";
import type { ParsedProgram } from "./eepWorkbook";

const day = (s: string | null | undefined) => (s ? new Date(s + "T00:00:00Z") : null);

export type WriteResult = {
  created: Record<string, number>;
  updated: Record<string, number>;
  notInWorkbook: number;
  ms: number;
};

export async function writeProgram(programId: string, p: ParsedProgram): Promise<WriteResult> {
  const t0 = Date.now();
  const created: Record<string, number> = {};
  const updated: Record<string, number> = {};
  const bump = (o: Record<string, number>, k: string, n = 1) => { o[k] = (o[k] ?? 0) + n; };

  const result = await db.$transaction(async (tx) => {
    const program = await tx.program.findUniqueOrThrow({ where: { id: programId } });
    const pid = program.id;
    const no = program.number;
    await tx.program.update({ where: { id: pid }, data: { reportDate: day(p.reportDate) ?? program.reportDate, ragGreen: p.ragGreen, ragAmber: p.ragAmber } });

    // ------------------------------------------------------------ streams and modules (matched by name / code within the program)
    const streamId = new Map<string, string>();
    for (const s of p.streams) {
      const found = await tx.stream.findFirst({ where: { programId: pid, OR: [{ id: `${pid}.ST-${s.key}` }, { name: s.name }] } });
      const row = found
        ? await tx.stream.update({ where: { id: found.id }, data: { name: s.name, weightPct: s.weightPct } })
        : await tx.stream.create({ data: { id: `${pid}.ST-${s.key}`, programId: pid, name: s.name, weightPct: s.weightPct } });
      bump(found ? updated : created, "streams");
      streamId.set(s.key, row.id);
    }
    const moduleId = new Map<string, string>();
    for (const m of p.modules) {
      const found = await tx.module.findFirst({ where: { code: m.code, stream: { programId: pid } } });
      const data = { name: m.name, weightPct: m.weightPct, streamId: streamId.get(m.streamKey)! };
      const row = found
        ? await tx.module.update({ where: { id: found.id }, data })
        : await tx.module.create({ data: { id: `${pid}.MOD-${m.code}`, code: m.code, ...data } });
      bump(found ? updated : created, "modules");
      moduleId.set(m.code, row.id);
    }

    // ------------------------------------------------------------ milestones
    const msId = new Map<string, string>(); // `${streamKey}|${code}`
    for (const m of p.milestones) {
      const sid = m.streamKey ? streamId.get(m.streamKey) ?? null : null;
      const found = await tx.milestone.findFirst({ where: { programId: pid, streamId: sid, code: m.code } });
      const data = { name: m.name, due: day(m.due) ?? found?.due ?? null };
      const row = found
        ? await tx.milestone.update({ where: { id: found.id }, data })
        : await tx.milestone.create({ data: { id: `${pid}.MS-${m.streamKey ?? "ALL"}-${m.code}`, ref: milestoneRef(no, m.streamKey, m.code), programId: pid, streamId: sid, code: m.code, ...data } });
      bump(found ? updated : created, "milestones");
      msId.set(`${m.streamKey}|${m.code}`, row.id);
    }
    const streamOfModule = new Map(p.modules.map((m) => [m.code, m.streamKey]));
    const milestoneFor = (moduleCode: string, code: string | null) => (code ? msId.get(`${streamOfModule.get(moduleCode)}|${code}`) ?? null : null);

    // ------------------------------------------------------------ program settings: custom field labels, lifecycle
    for (const f of p.customFields)
      await tx.customField.upsert({ where: { programId_slot: { programId: pid, slot: f.slot } }, update: { label: f.label, type: f.type }, create: { programId: pid, ...f } });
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
      if (id) { await tx.gap.update({ where: { id }, data }); bump(updated, "gaps"); gapId.set(g.gapCode, id); }
      else {
        const row = await tx.gap.create({ data: { id: `${pid}.GAP-${g.gapCode}`, gapCode: g.gapCode, ...data } });
        bump(created, "gaps"); gapId.set(g.gapCode, row.id);
      }
    }

    // ------------------------------------------------------------ tasks: parents before children, new ones numbered in one block
    const tid = (key: string) => `${pid}.${key}`;
    const ids = p.tasks.map((t) => tid(t.key));
    const existing = new Map((await tx.task.findMany({ where: { id: { in: ids } }, select: { id: true } })).map((t) => [t.id, true]));
    const fresh = p.tasks.filter((t) => !existing.has(tid(t.key)));
    const freshTasks = fresh.filter((t) => t.kind === "TASK").length;
    let nextNo = await reserveRefs(tx, pid, "TSK", freshTasks);
    const depthOf = new Map<string, number>();
    const byKey = new Map(p.tasks.map((t) => [t.key, t]));
    const depth = (k: string): number => {
      if (depthOf.has(k)) return depthOf.get(k)!;
      const t = byKey.get(k)!;
      const v = t.parentKey && byKey.has(t.parentKey) ? 1 + depth(t.parentKey) : 0;
      depthOf.set(k, v);
      return v;
    };
    const rowData = (t: ParsedProgram["tasks"][number]) => ({
      parentId: t.parentKey && byKey.has(t.parentKey) ? tid(t.parentKey) : null,
      depth: Math.min(depth(t.key), 2), moduleId: moduleId.get(t.moduleCode)!, milestoneId: milestoneFor(t.moduleCode, t.milestoneCode),
      kind: t.kind, itemType: t.itemType, lifecycleStep: t.lifecycleStep, activityCode: t.activityCode, sourceStatus: t.sourceStatus,
      title: t.title, detail: t.detail, ownerName: t.ownerName,
      plannedStart: day(t.plannedStart), plannedEnd: day(t.plannedEnd), actualStart: day(t.actualStart), actualEnd: day(t.actualEnd),
      pctComplete: t.pct, status: t.status as TaskStatus, custom: Object.keys(t.custom).length ? t.custom : undefined,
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
      await tx.task.update({ where: { id: tid(t.key) }, data: { ...rowData(t), sortOrder: position.get(t.key)! } });
      bump(updated, "tasks");
    }
    // Gap links follow the workbook.
    await tx.taskGap.deleteMany({ where: { taskId: { in: ids } } });
    const links = p.tasks.flatMap((t) => [...new Set(t.gapCodes)].filter((c) => gapId.has(c)).map((c) => ({ taskId: tid(t.key), gapId: gapId.get(c)! })));
    for (let i = 0; i < links.length; i += 1000) await tx.taskGap.createMany({ data: links.slice(i, i + 1000), skipDuplicates: true });
    const notInWorkbook = await tx.task.count({ where: { module: { stream: { programId: pid } }, id: { notIn: ids } } });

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
    for (const r of p.resources) {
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
    return { notInWorkbook };
  }, { timeout: 600_000, maxWait: 20_000 });

  return { created, updated, notInWorkbook: result.notInWorkbook, ms: Date.now() - t0 };
}
