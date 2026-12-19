/* eslint-disable @typescript-eslint/no-explicit-any -- seed reads untyped JSON from the EEP workbook extract */
/* Dev seed. Loads:
   - the EEP sample (prisma/seed-data/eep-sample.json, extracted from Manas's real EEP programme workbook) as program 2001
   - two contrast programs from the v1 prototype: EEP AMS (3001) and FMCG S/4 Rollout (2002)
   - the sample users of the v1 prototype (<first name>@pulse.local, password SEED_PASSWORD, default Pulse@2026)
   Every numbered record gets its reference (2001-TSK-0001, 2001-DEP-001, 2001-RSK-001, 2001-MS-SAP-M1) and the
   sequences are set past them, so new records continue the numbering. Safe to run twice (upserts). Dev only. */
import { PrismaClient, Role, TaskStatus, TaskSide } from "@prisma/client";
import bcrypt from "bcryptjs";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { formatRef, milestoneRef, PROJECT_TYPES, type RefCode } from "../src/lib/refs";
import { objectTitle } from "../src/lib/taskTitle";
import { seedPeople } from "./seed-people";
import { seedM6 } from "./seed-m6";
import { rollup } from "../src/lib/progress";
import { seedAms } from "./seed-ams";
import { isPlaceholder } from "../src/lib/personSync";
import { ensureOpenSeats } from "../src/server/people/openSeats";

const db = new PrismaClient();
const d = JSON.parse(fs.readFileSync(path.join(__dirname, "seed-data/eep-sample.json"), "utf8"));
const day = (s?: string | null) => (s ? new Date(s + "T00:00:00Z") : null);

const EEP = { id: "PG-EEP", number: 2001 };
const AMS = { id: "PG-EEP-AMS", number: 3001 };
const FMCG = { id: "PG-FMCG-S4", number: 2002 };

// [name, handle, org role, title, program roles]
const USERS: [string, string, Role, string, [string, Role][]][] = [
  ["Rajiv Menon", "rajiv", "CEO", "Chief Executive Officer", []],
  ["Neha Kapoor", "neha", "CFO", "Chief Financial Officer", []],
  ["Sanjay Rao", "sanjay", "ADMIN", "Administrator", []],
  ["Vikram Sethi", "vikram", "PORTFOLIO_MGR", "Portfolio Manager, Power and Utilities", []],
  ["Manas Pradhan", "manas", "PROGRAM_MGR", "Program Manager", [[EEP.id, "PROGRAM_MGR"], [AMS.id, "PROGRAM_MGR"]]],
  ["Priya Nair", "priya", "PROGRAM_MGR", "Program Manager", [[FMCG.id, "PROGRAM_MGR"]]],
  ["Arvind Kumar", "arvind", "DELIVERY_MGR", "Delivery Manager", [[EEP.id, "DELIVERY_MGR"], [AMS.id, "DELIVERY_MGR"]]],
  ["Umar Shehzad Aslam", "umar", "MODULE_LEAD", "Module Lead MM", [[EEP.id, "MODULE_LEAD"]]],
  ["Kuldeep Panchal", "kuldeep", "MODULE_LEAD", "Module Lead Finance", [[EEP.id, "MODULE_LEAD"]]],
  ["Shivam Kumar", "shivam", "ENGINEER", "Engineer", [[EEP.id, "ENGINEER"]]],
  ["Rohan Das", "rohan", "CONTRACTOR", "SAP EWM Contractor", [[EEP.id, "CONTRACTOR"]]],
  ["Deepa Mishra", "deepa", "HR_HEAD", "Head of HR", []],
  ["Ananya Rath", "ananya", "HR_EXEC", "HR Executive / Recruiter", []],
  ["Abebe Tadesse", "abebe", "CUST_SPONSOR", "Customer Sponsor", [[EEP.id, "CUST_SPONSOR"]]],
  ["Selam Bekele", "selam", "CUST_PM", "Customer Project Manager", [[EEP.id, "CUST_PM"], [AMS.id, "CUST_PM"]]],
  ["Dawit Haile", "dawit", "CUST_RESOURCE", "Customer Resource", [[EEP.id, "CUST_RESOURCE"]]],
];
const MODULE_LEADS: Record<string, string> = { "MOD-MM": "umar", "MOD-FIN": "kuldeep" };

async function setSequence(programId: string, code: RefCode, next: number) {
  await db.sequence.upsert({ where: { programId_code: { programId, code } }, update: { next }, create: { programId, code, next } });
}

/** "10 - UAT Pending / In Progress" -> { step: "10", status, pct from the lifecycle } */
function devStatus(s: string | null, steps: { code: string; pct: number }[]) {
  const code = (s || "01").slice(0, 2);
  const pct = steps.find((x) => x.code === code)?.pct ?? 0;
  const status: TaskStatus = code === "12" ? "COMPLETE" : code === "01" ? "NOT_STARTED" : "IN_PROGRESS";
  return { code, pct, status };
}

async function main() {
  const hash = await bcrypt.hash(process.env.SEED_PASSWORD || "Pulse@2026", 10);

  for (const [digit, name] of Object.entries(PROJECT_TYPES))
    await db.projectType.upsert({ where: { digit: Number(digit) }, update: {}, create: { digit: Number(digit), name } });

  // ---------------------------------------------------------------- org structure
  for (const p of [...d.portfolio, { id: "PF-FMCG", name: "FMCG", industry: "FMCG" }])
    await db.portfolio.upsert({ where: { id: p.id }, update: {}, create: { id: p.id, name: p.name, industry: p.industry } });
  for (const c of [...d.customer, { id: "CU-ZENITH", name: "Zenith Foods (sample)", short: "ZEN" }])
    await db.customer.upsert({ where: { id: c.id }, update: {}, create: { id: c.id, name: c.name, short: c.short } });

  const g = d.program[0];
  await db.program.upsert({
    where: { id: g.id }, update: {},
    create: { id: g.id, number: EEP.number, code: g.code, name: g.name, type: g.type, portfolioId: g.portfolio_id, customerId: g.customer_id,
      reportDate: day(g.report_date), ragGreen: g.rag_thresholds?.green ?? -0.05, ragAmber: g.rag_thresholds?.amber ?? -0.15 },
  });
  await db.program.upsert({
    where: { id: AMS.id }, update: {},
    create: { id: AMS.id, number: AMS.number, code: "EEP-AMS", name: "EEP AMS", type: "AMS", portfolioId: "PF-POWER", customerId: "CU-EEP", reportDate: day(g.report_date) },
  });
  await db.program.upsert({
    where: { id: FMCG.id }, update: {},
    create: { id: FMCG.id, number: FMCG.number, code: "FMCG-S4", name: "FMCG S/4 Rollout", type: "PROJECT", portfolioId: "PF-FMCG", customerId: "CU-ZENITH", reportDate: day(g.report_date) },
  });

  for (const s of d.stream) await db.stream.upsert({ where: { id: s.id }, update: {}, create: { id: s.id, programId: s.program_id, name: s.name, weightPct: s.weight_pct ?? 0 } });
  for (const m of d.module) await db.module.upsert({ where: { id: m.id }, update: {}, create: { id: m.id, streamId: m.stream_id, code: m.code, name: m.name, weightPct: m.weight_pct ?? 0 } });
  const streamKey = (id: string | null) => (id ? id.replace(/^ST-/, "") : null);
  for (const m of d.milestone)
    await db.milestone.upsert({
      where: { id: m.id }, update: {},
      create: { id: m.id, ref: milestoneRef(EEP.number, streamKey(m.stream_id), m.code), programId: m.program_id, streamId: m.stream_id, code: m.code, name: m.name, due: day(m.due), status: m.status },
    });
  for (const f of d.frd) await db.frd.upsert({ where: { id: f.id }, update: {}, create: { id: f.id, moduleId: f.module_id, title: f.title, version: f.version } });
  for (const x of d.gap)
    await db.gap.upsert({
      where: { id: x.id }, update: {},
      create: { id: x.id, frdId: x.frd_id, gapCode: x.gap_code, title: x.title, milestoneId: x.milestone_id, stage: x.stage || "NOT_STARTED", owner: x.owner,
        sourceStatus: x.source_status, gapType: x.gap_type, deliveredBy: x.delivered_by, due: day(x.due) },
    });
  for (const lc of d.lifecycle)
    await db.lifecycle.upsert({ where: { programId_itemType: { programId: lc.scope_id, itemType: lc.item_type } }, update: {}, create: { programId: lc.scope_id, itemType: lc.item_type, steps: lc.steps } });
  for (const cf of d.custom_field)
    await db.customField.upsert({ where: { programId_slot: { programId: cf.scope_id, slot: cf.slot } }, update: {}, create: { programId: cf.scope_id, slot: cf.slot, label: cf.label, type: cf.type } });

  // ---------------------------------------------------------------- users and memberships
  const userIds: Record<string, string> = {};
  for (const [name, handle, role, title, progs] of USERS) {
    const isCust = role.startsWith("CUST_");
    const u = await db.user.upsert({
      where: { email: `${handle}@pulse.local` }, update: {},
      create: { email: `${handle}@pulse.local`, name, passwordHash: hash, orgRole: role, title, customerId: isCust ? "CU-EEP" : null },
    });
    userIds[handle] = u.id;
    for (const [programId, r] of progs)
      await db.membership.upsert({ where: { userId_programId: { userId: u.id, programId } }, update: {}, create: { userId: u.id, programId, role: r } });
  }
  for (const [moduleId, handle] of Object.entries(MODULE_LEADS)) await db.module.update({ where: { id: moduleId }, data: { leadId: userIds[handle] } });
  const userByName = new Map(USERS.map(([name, handle]) => [name.toLowerCase(), userIds[handle]]));
  // The workbook names owners loosely ("Umar / Shriya"). The first name listed owns the task when it is a sample user's
  // full name, or their first name and no other resource shares it (three Shivams: no match).
  const firstCount = new Map<string, number>();
  for (const r of d.resource) { const f = r.name.split(" ")[0].toLowerCase(); firstCount.set(f, (firstCount.get(f) ?? 0) + 1); }
  const ownerOf = (owner?: string | null) => {
    const first = String(owner ?? "").split(/[\/+,&]/)[0].trim().toLowerCase();
    if (!first) return null;
    if (userByName.has(first)) return userByName.get(first)!;
    if (first.includes(" ") || firstCount.get(first) !== 1) return null;
    return USERS.filter(([n]) => n.split(" ")[0].toLowerCase() === first).map(([, h]) => userIds[h])[0] ?? null;
  };

  // ---------------------------------------------------------------- tasks (parents first), then RICEFW dev objects
  const byId = new Map<string, any>(d.task.map((t: any) => [t.id, t]));
  const depth = (t: any): number => (t.parent_id && byId.has(t.parent_id) ? 1 + depth(byId.get(t.parent_id)) : 0);
  const tasks = [...d.task].sort((a: any, b: any) => depth(a) - depth(b) || (a.src_row_no ?? 0) - (b.src_row_no ?? 0));
  let tsk = 0;
  for (const t of tasks) {
    const isTask = t.kind !== "SECTION";
    await db.task.upsert({
      where: { id: t.id }, update: {},
      create: {
        id: t.id, ref: isTask ? formatRef(EEP.number, "TSK", ++tsk) : null,
        parentId: t.parent_id && byId.has(t.parent_id) ? t.parent_id : null, depth: Math.min(depth(t), 2),
        moduleId: t.module_id, milestoneId: t.milestone_id || null, kind: t.kind || "TASK", itemType: t.item_type || "TASK",
        title: t.title, detail: t.detail, ownerName: t.owner_name, ownerId: ownerOf(t.owner_name),
        side: (t.side as TaskSide) || "INTERNAL", activityCode: t.activity_code, sourceStatus: t.source_status,
        plannedStart: day(t.planned_start), plannedEnd: day(t.planned_end), actualStart: day(t.actual_start), actualEnd: day(t.actual_end),
        pctComplete: t.pct_complete ?? 0, status: (t.status as TaskStatus) || "NOT_STARTED", sortOrder: t.src_row_no ?? 0,
      },
    });
  }
  const steps = d.lifecycle.find((l: any) => l.item_type === "DEV_OBJECT")?.steps ?? [];
  const msByCode = new Map<string, string>(d.milestone.filter((m: any) => m.stream_id === "ST-SAP").map((m: any) => [m.code, m.id]));
  for (const [i, o] of d.dev_object.entries() as [number, any][]) {
    const s = devStatus(o.lifecycle_status, steps);
    await db.task.upsert({
      where: { id: `DEV-${o.id}` }, update: {},
      create: {
        id: `DEV-${o.id}`, ref: formatRef(EEP.number, "TSK", ++tsk), moduleId: "MOD-PS", milestoneId: msByCode.get(o.milestone) ?? null,
        kind: "TASK", itemType: "DEV_OBJECT", lifecycleStep: s.code, sourceStatus: o.lifecycle_status,
        title: objectTitle(o.type_name, o.description, o.id), detail: o.history, ownerName: [o.functional, o.abap].filter(Boolean).join(" / ") || null,
        plannedStart: day(o.planned_start), plannedEnd: day(o.planned_end), actualStart: day(o.actual_start), actualEnd: day(o.actual_end),
        pctComplete: o.mgmt_pct ?? s.pct, status: s.status, sortOrder: 100_000 + i, custom: { "1": o.id },
      },
    });
    const gap = d.gap.find((x: any) => x.gap_code === o.gap_code);
    if (gap) await db.taskGap.upsert({ where: { taskId_gapId: { taskId: `DEV-${o.id}`, gapId: gap.id } }, update: {}, create: { taskId: `DEV-${o.id}`, gapId: gap.id } });
  }
  await setSequence(EEP.id, "TSK", tsk + 1);
  for (const tg of d.task_gap)
    if (byId.has(tg.task_id) && d.gap.some((x: any) => x.id === tg.gap_id))
      await db.taskGap.upsert({ where: { taskId_gapId: { taskId: tg.task_id, gapId: tg.gap_id } }, update: {}, create: { taskId: tg.task_id, gapId: tg.gap_id } });

  // ---------------------------------------------------------------- dependencies, risks, decisions, deliverables, scope
  let dep = 0;
  for (const x of d.dependency)
    await db.dependency.upsert({
      where: { id: x.id }, update: {},
      create: { id: x.id, ref: formatRef(EEP.number, "DEP", ++dep), programId: x.program_id, stream: x.stream, module: x.module, description: x.description,
        itemsCovered: x.items_covered, linkedGapCodes: x.linked_gap_codes ?? [], requestType: x.request_type, ownerSide: x.owner_side,
        owner: x.customer_owner || x.internal_owner, internalOwner: x.internal_owner, customerOwner: x.customer_owner,
        raisedOn: day(x.raised_on), neededBy: day(x.needed_by), status: x.status || "OPEN", log: x.log },
    });
  await setSequence(EEP.id, "DEP", dep + 1);
  let rsk = 0;
  for (const r of d.risk)
    await db.risk.upsert({
      where: { id: r.id }, update: {},
      create: { id: r.id, ref: formatRef(EEP.number, "RSK", ++rsk), programId: r.program_id, area: r.area, module: r.module, title: r.title,
        severity: r.severity, impact: r.impact, mitigation: r.mitigation, ownerName: r.owner_name, status: r.status || "Open" },
    });
  await setSequence(EEP.id, "RSK", rsk + 1);
  for (const o of d.open_item)
    await db.openItem.upsert({
      where: { id: o.id }, update: {},
      create: { id: o.id, programId: EEP.id, area: o.area, title: o.title, impact: o.impact, owner: o.owner, neededBy: o.needed_by, linkedGapCode: o.linked_gap_code, status: o.status || "Open" },
    });
  for (const x of d.deliverable)
    await db.deliverable.upsert({
      where: { id: x.id }, update: {},
      create: { id: x.id, streamId: x.stream_id, milestoneId: x.milestone_id, title: x.title, planLink: x.plan_link, buildStatus: x.build_status, customerSignoff: x.customer_signoff, evidence: x.evidence },
    });
  for (const s of d.scope_item)
    await db.scopeItem.upsert({
      where: { id: s.id }, update: {},
      create: { id: s.id, moduleId: s.module_id, processArea: s.process_area, processCode: s.process_code, title: s.title, detail: s.detail, type: s.type, ownerName: s.owner_name, source: s.source || "CONTRACT", status: s.status || "OPEN" },
    });

  // ---------------------------------------------------------------- resources and allocation (money left empty: no real pay data)
  // Open positions are vacancies, not people: open Resource Requests instead (Manas, 19 Dec).
  type SeedRes = { id: string; name: string; designation: string | null };
  type SeedAlloc = { resource_id: string; program_id: string; pct: number | null };
  const resList = d.resource as SeedRes[], allocList = d.allocation as SeedAlloc[];
  const seatIds = new Set(resList.filter((r) => isPlaceholder(r.name)).map((r) => r.id));
  for (const programId of new Set(allocList.filter((a) => seatIds.has(a.resource_id)).map((a) => a.program_id)))
    await ensureOpenSeats(db, programId, allocList.filter((a) => a.program_id === programId && seatIds.has(a.resource_id))
      .map((a) => ({ designation: resList.find((r) => r.id === a.resource_id)?.designation, pct: a.pct })));
  for (const r of d.resource.filter((x: SeedRes) => !seatIds.has(x.id)))
    await db.resource.upsert({
      where: { id: r.id }, update: {},
      create: { id: r.id, name: r.name, userId: userByName.get(r.name.toLowerCase()) ?? null, resourceType: r.resource_type, designation: r.designation, location: r.location, compType: r.comp_type },
    });
  for (const a of d.allocation.filter((x: SeedAlloc) => !seatIds.has(x.resource_id)))
    await db.allocation.upsert({ where: { resourceId_programId: { resourceId: a.resource_id, programId: a.program_id } }, update: {}, create: { resourceId: a.resource_id, programId: a.program_id, pct: a.pct ?? 100 } });

  // ---------------------------------------------------------------- contrast programs (small, so lists and scope checks have more than one program)
  await db.stream.upsert({ where: { id: "ST-AMS-SUP" }, update: {}, create: { id: "ST-AMS-SUP", programId: AMS.id, name: "Application Support", weightPct: 100 } });
  for (const [code, name] of [["PS", "Project System (PS)"], ["MM", "Materials Management (MM)"]])
    await db.module.upsert({ where: { id: `MOD-AMS-${code}` }, update: {}, create: { id: `MOD-AMS-${code}`, streamId: "ST-AMS-SUP", code, name } });

  await db.stream.upsert({ where: { id: "ST-FMCG-S4" }, update: {}, create: { id: "ST-FMCG-S4", programId: FMCG.id, name: "S/4HANA Rollout", weightPct: 100 } });
  await db.milestone.upsert({ where: { id: "MS-FMCG-M1" }, update: {}, create: { id: "MS-FMCG-M1", ref: milestoneRef(FMCG.number, null, "M1"), programId: FMCG.id, code: "M1", name: "Blueprint Sign-off", due: day("2027-01-29") } });
  const fmcgTasks: [string, string, string, string, string, number, TaskStatus][] = [
    ["FI", "Finance (FI)", "Chart of accounts mapping", "2026-11-02", "2026-11-27", 1, "COMPLETE"],
    ["FI", "Finance (FI)", "Asset accounting design workshop", "2026-12-01", "2026-12-19", 0.6, "IN_PROGRESS"],
    ["FI", "Finance (FI)", "Bank integration design", "2026-12-14", "2027-01-15", 0.1, "IN_PROGRESS"],
    ["SD", "Sales and Distribution (SD)", "Pricing procedure design", "2026-11-16", "2026-12-11", 0.7, "IN_PROGRESS"],
    ["SD", "Sales and Distribution (SD)", "Distributor portal requirements", "2026-12-07", "2027-01-08", 0, "NOT_STARTED"],
  ];
  let ft = 0;
  for (const [code, mname, title, start, end, pct, status] of fmcgTasks) {
    await db.module.upsert({ where: { id: `MOD-FMCG-${code}` }, update: {}, create: { id: `MOD-FMCG-${code}`, streamId: "ST-FMCG-S4", code, name: mname, weightPct: 50 } });
    const id = `FMCG-T${String(++ft).padStart(3, "0")}`;
    await db.task.upsert({
      where: { id }, update: {},
      create: { id, ref: formatRef(FMCG.number, "TSK", ft), moduleId: `MOD-FMCG-${code}`, milestoneId: "MS-FMCG-M1", title, ownerName: "Priya Nair",
        plannedStart: day(start), plannedEnd: day(end), pctComplete: pct, status, sortOrder: ft },
    });
  }
  await setSequence(FMCG.id, "TSK", ft + 1);

  // ---------------------------------------------------------------- sample access requests (from the auth prototype)
  if (!(await db.accessRequest.count()))
    await db.accessRequest.createMany({
      data: [
        { name: "Meron Alemu", email: "meron.alemu@eep.example", side: "CUSTOMER", programId: EEP.id, roleWanted: "CUST_RESOURCE", reason: "EEP finance key user for UAT of PS budgets.", createdAt: day("2026-12-17")! },
        { name: "Tarun Bedi", email: "tarun.bedi@orane.example", side: "ORANE", programId: EEP.id, roleWanted: "ENGINEER", reason: "Joining MM team as ABAP developer from 21 Dec.", createdAt: day("2026-12-16")! },
        { name: "Kiran Shah", email: "kiran.shah@orane.example", side: "ORANE", programId: EEP.id, roleWanted: "PROGRAM_MGR", reason: "Backup program manager during January leave.", createdAt: day("2026-12-14")! },
      ],
    });

  await seedPeople(db, userIds); // People module (M4)
  await seedM6(db); // M6: meetings, vault register, service account
  await seedInsight(userIds);
  await seedDelivery(userIds);
  await seedAms(db); // ==== AMS ====

  const n = await db.task.count();
  console.log(`Seeded 3 programs, ${n} tasks (${d.dev_object.length} RICEFW objects), ${d.gap.length} Gaps, ${d.dependency.length} dependencies, ${d.resource.length} resources, ${USERS.length} users.`);
}

// ---------------------------------------------------------------- INSIGHT (M5): money, billing, cost, progress history, links, notes
// SAMPLE figures in INR, as in the v1 prototype (EEP 18.6 Cr, EEP AMS 4.2 Cr, FMCG 9.4 Cr). Only fills what is empty, so
// edits made in the app survive a re-seed.
async function seedInsight(userIds: Record<string, string>) {
  const report = day(d.program[0].report_date)!;
  const M = (y: number, m: number) => new Date(Date.UTC(y, m - 1, 1));
  const money: [string, number, number][] = [[EEP.id, 186_000_000, 0.7], [AMS.id, 42_000_000, 0.72], [FMCG.id, 94_000_000, 0.72]];
  for (const [id, value, budgetShare] of money) {
    const p = await db.program.findUniqueOrThrow({ where: { id } });
    if (p.contractValue == null) await db.program.update({ where: { id }, data: { contractValue: value, currency: "INR" } });
    await db.programFinance.upsert({ where: { programId: id }, update: {}, create: { programId: id, budgetCost: Math.round(value * budgetShare), targetMarginPct: 25 } });
  }

  if (!(await db.billingEvent.count())) {
    // EEP: each stream's share of the contract split over its dated milestones; past-due ones invoiced (M1 paid).
    const streams = await db.stream.findMany({ where: { programId: EEP.id }, include: { milestones: { where: { due: { not: null } }, orderBy: { due: "asc" } } } });
    for (const st of streams) {
      const share = (186_000_000 * st.weightPct) / 100 / (st.milestones.length || 1);
      for (const m of st.milestones) {
        const past = m.due! < report;
        const status = past ? (m.code === "M1" ? "PAID" : "INVOICED") : "PLANNED";
        await db.billingEvent.create({ data: { programId: EEP.id, milestoneId: m.id, label: `${m.code} ${m.name}`, due: m.due!, amount: Math.round(share), status,
          invoiceNo: past ? `INV-2001-${m.code}` : null, invoicedOn: past ? m.due : null, paidOn: status === "PAID" ? new Date(m.due!.getTime() + 21 * 864e5) : null } });
      }
    }
    const fee = 3_500_000;
    for (let i = 0; i < 12; i++) {
      const due = new Date(Date.UTC(2026, 9 + i + 1, 0));
      const status = i < 2 ? "PAID" : due < report ? "INVOICED" : "PLANNED";
      await db.billingEvent.create({ data: { programId: AMS.id, label: `AMS fee ${due.toISOString().slice(0, 7)}`, due, amount: fee, status, invoiceNo: status !== "PLANNED" ? `INV-3001-${i + 1}` : null, invoicedOn: status !== "PLANNED" ? due : null, paidOn: status === "PAID" ? new Date(due.getTime() + 15 * 864e5) : null } });
    }
    const fm: [string, number, string, string][] = [["2026-11-30", 9_400_000, "PAID", "Wave 1 Hypercare Exit"], ["2026-12-22", 7_050_000, "INVOICED", "Wave 2 Build Complete"], ["2027-02-08", 14_100_000, "PLANNED", "Wave 2 Go-Live"], ["2027-03-26", 9_400_000, "PLANNED", "Wave 3 Design Sign-off"]];
    for (const [due, amount, status, label] of fm)
      await db.billingEvent.create({ data: { programId: FMCG.id, milestoneId: label.includes("Design") ? "MS-FMCG-M1" : null, label, due: day(due)!, amount, status, invoiceNo: status !== "PLANNED" ? `INV-2002-${due.slice(5, 7)}` : null, invoicedOn: status !== "PLANNED" ? day("2026-12-01") : null, paidOn: status === "PAID" ? day("2026-12-12") : null } });
  }

  if (!(await db.costLine.count())) {
    const plan: [string, number, number, [number, number][]][] = [
      [EEP.id, 7_000_000, 650_000, [[2026, 5], [2026, 6], [2026, 7], [2026, 8], [2026, 9], [2026, 10], [2026, 11], [2026, 12]]],
      [AMS.id, 2_300_000, 150_000, [[2026, 10], [2026, 11], [2026, 12]]],
      [FMCG.id, 3_100_000, 300_000, [[2026, 9], [2026, 10], [2026, 11], [2026, 12]]],
    ];
    for (const [programId, labour, other, months] of plan)
      for (const [y, m] of months) {
        const part = y === 2026 && m === 12 ? 0.6 : 1; // December so far
        await db.costLine.createMany({ data: [
          { programId, month: M(y, m), category: "LABOUR", label: "Delivery team (sample)", amount: Math.round(labour * part) },
          { programId, month: M(y, m), category: m % 3 === 0 ? "TRAVEL" : "OVERHEAD", label: m % 3 === 0 ? "On-site travel (sample)" : "Shared Basis pool (sample)", amount: Math.round(other * part) },
        ] });
      }
  }

  if (!(await db.progressSnapshot.count())) {
    // Weekly history for 26 weeks: expected from the plan at that date; actual trails it a little more each week back.
    for (const id of [EEP.id, FMCG.id]) {
      const tasks = await db.task.findMany({ where: { module: { stream: { programId: id } } }, select: { kind: true, plannedStart: true, plannedEnd: true, pctComplete: true } });
      const now = rollup(tasks, report);
      const ratio = now.expected ? now.actual / now.expected : 1;
      for (let w = 26; w >= 1; w--) {
        const asOf = new Date(report.getTime() - w * 7 * 864e5);
        const e = rollup(tasks, asOf).expected;
        await db.progressSnapshot.create({ data: { programId: id, asOf, expectedPct: e, actualPct: Math.min(now.actual, e * (ratio + (1 - ratio) * (w / 40))) } });
      }
    }
  }

  if (!(await db.quickLink.count()))
    await db.quickLink.createMany({ data: [
      { programId: EEP.id, label: "EEP SharePoint · Project Documents", url: "https://sharepoint.com/" },
      { programId: EEP.id, label: "Teams · EEP Delivery Channel", url: "https://teams.microsoft.com/" },
      { programId: EEP.id, label: "SAP Cloud ALM · EEP", url: "https://www.sap.com/products/technology-platform/cloud-alm.html" },
    ] });
  const manas = userIds.manas;
  if (manas && !(await db.stickyNote.count({ where: { userId: manas } })))
    await db.stickyNote.createMany({ data: [
      { userId: manas, text: "Ask Selam for the MM master data owner names before Friday review", color: "y", page: "/programs/EEP" },
      { userId: manas, text: "Check CR margin with Neha before the steering committee", color: "b", page: "/pnl/EEP" },
    ] });
  if (manas)
    for (const [path, label] of [["/dashboards/program?p=EEP", "EEP Program Dashboard"], ["/pnl/EEP", "P&L · EEP"]])
      await db.favorite.upsert({ where: { userId_path: { userId: manas, path } }, update: {}, create: { userId: manas, path, label } });
}

// ---------------------------------------------------------------- M2 delivery records: refs, vault folders, escalation, sample FRD PDF
async function seedDelivery(userIds: Record<string, string>) {
  // FRD reference and the deliverables' program (older rows only knew their stream)
  for (const f of await db.frd.findMany({ where: { ref: null }, include: { module: { include: { stream: { include: { program: true } } } } } }))
    await db.frd.update({ where: { id: f.id }, data: { ref: `${f.module.stream.program.number}-FRD-${f.module.code}` } });
  for (const x of await db.deliverable.findMany({ where: { programId: null, streamId: { not: null } }, include: { stream: true } }))
    await db.deliverable.update({ where: { id: x.id }, data: { programId: x.stream!.programId } });
  // Open items get 2001-DEC-001 ...
  let dec = 0;
  for (const o of await db.openItem.findMany({ where: { programId: EEP.id }, orderBy: { id: "asc" } }))
    if (!o.ref) await db.openItem.update({ where: { id: o.id }, data: { ref: formatRef(EEP.number, "DEC", ++dec) } });
    else dec++;
  if (dec) await setSequence(EEP.id, "DEC", Math.max(dec + 1, (await db.sequence.findUnique({ where: { programId_code: { programId: EEP.id, code: "DEC" } } }))?.next ?? 1));

  // Escalation matrix (the v1 default) for EEP
  for (const [level, daysLate, notify] of [["L1", 0, "Module Lead"], ["L2", 14, "Program Manager + Customer Project Manager (CPM)"], ["L3", 30, "Delivery Head + Customer Sponsor"]] as const)
    await db.escalationRule.upsert({ where: { programId_level: { programId: EEP.id, level } }, update: {}, create: { programId: EEP.id, level, daysLate, notify } });

  // Vault folders
  const folder = async (programId: string, vault: string, path: string[], internal = false) => {
    let parentId: string | null = null;
    for (const [i, name] of path.entries()) {
      const found: { id: string } | null = await db.docFolder.findFirst({ where: { programId, vault, parentId, name } });
      parentId = found ? found.id : (await db.docFolder.create({ data: { programId, vault, parentId, name, internal: internal && i === path.length - 1 } })).id;
    }
    return parentId!;
  };
  for (const p of [EEP.id, FMCG.id]) {
    for (const f of [["Requirements"], ["Solution Documents"], ["Meeting Minutes"], ["Deliverables"], ["Training"]]) await folder(p, "PROJECT", f);
    await folder(p, "PROJECT", ["Internal Working"], true);
    for (const f of [["Contracts"], ["Invoices"], ["Contractor SOWs"]]) await folder(p, "FINANCIAL", f);
  }

  // A small sample FRD PDF so the preview works out of the box (written straight to UPLOAD_DIR, dev only).
  const frd = await db.frd.findUnique({ where: { id: "FRD-PS" }, include: { gaps: { take: 3, orderBy: { gapCode: "asc" } } } });
  if (frd && !frd.documentId) {
    const lines = ["Functional Requirements: Project System (PS)", "2001-FRD-PS · Customer x Orane · SAMPLE", "", ...frd.gaps.map((g) => `${g.gapCode}  ${g.title.slice(0, 70)}`), "", "Sample file created by the dev seed."];
    const pdf = samplePdf(lines);
    const key = `${EEP.id}/docs/seed/FRD-PS-sample.pdf`;
    const dir = path.resolve(process.env.UPLOAD_DIR || path.join(process.cwd(), "uploads"));
    fs.mkdirSync(path.join(dir, path.dirname(key)), { recursive: true });
    fs.writeFileSync(path.join(dir, key), pdf);
    const folderId = await folder(EEP.id, "PROJECT", ["Requirements", "PS"]);
    const seq = await db.sequence.upsert({ where: { programId_code: { programId: EEP.id, code: "DOC" } }, update: { next: { increment: 1 } }, create: { programId: EEP.id, code: "DOC", next: 2 } });
    const doc = await db.document.create({
      data: {
        ref: formatRef(EEP.number, "DOC", seq.next - 1), programId: EEP.id, folderId, title: "2001-FRD-PS · PS functional requirements (FRD)", kind: "FRD",
        linkedType: "FRD", linkedId: frd.id, currentVersion: 1, createdById: userIds.manas,
        versions: { create: { version: 1, storageKey: key, fileName: "FRD-PS-sample.pdf", mime: "application/pdf", size: pdf.length, sha256: crypto.createHash("sha256").update(pdf).digest("hex"), uploadedById: userIds.manas, note: "Sample" } },
      },
    });
    await db.frd.update({ where: { id: frd.id }, data: { documentId: doc.id, status: "SIGNED", version: "1.0", signedOn: day("2026-09-30"), signedBy: "Abebe Tadesse" } });
  }
}

/** A one-page PDF with the given lines (Helvetica), built by hand so the seed needs no PDF library. */
function samplePdf(lines: string[]): Buffer {
  const esc = (t: string) => t.replace(/[^\x20-\x7e]/g, "-").replace(/([()\\])/g, "\\$1");
  const text = lines.map((l, i) => `BT /F1 ${i === 0 ? 16 : 11} Tf 60 ${770 - i * 22} Td (${esc(l)}) Tj ET`).join("\n");
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`,
  ];
  let out = "%PDF-1.4\n";
  const offs: number[] = [];
  objs.forEach((o, i) => { offs.push(Buffer.byteLength(out)); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(() => db.$disconnect());
