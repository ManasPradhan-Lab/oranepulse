/* People module (M4) sample data: modules and People Managers on allocations, holidays, this month's attendance,
   leave and WFH requests, staffing statuses, resource requests, timesheets and HR (JDs, candidates, interviews, targets).
   Deterministic (hash of ids), relative to today, safe to run twice. All people data here is SAMPLE. Dev only. */
import type { PrismaClient } from "@prisma/client";
import { formatRef } from "../src/lib/refs";
import { addDaysIso, isWeekend, monthDays, weekStart } from "../src/lib/people";

const hash = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const day = (s: string) => new Date(s + "T00:00:00Z");

// Designation keyword -> module code (EEP)
const MOD_BY_DESIG: [RegExp, string][] = [
  [/PS App|^PS\b|PS\/EAM/i, "PS"], [/EAM/i, "EAM"], [/MM\/EWM|EWM/i, "EWM"], [/\bMM\b/i, "MM"], [/Finance|GRC/i, "FIN"], [/SEMS|Asset App/i, "SEMS"],
  [/Basis|ITSM/i, "ITSM"], [/HR App/i, "HRAPP"], [/HCM/i, "HCM"], [/Cyber|ISO/i, "ISO"], [/\bSD\b|SD Consultant/i, "SD"], [/EHS/i, "EHSM"], [/Camera/i, "CAM"],
];
const ABAP_POOL = ["PS", "MM", "FIN", "EWM"];

export async function seedPeople(db: PrismaClient, users: Record<string, string>) {
  const today = new Date(Date.now() + 330 * 60e3).toISOString().slice(0, 10); // IST
  const eepMods = new Map((await db.module.findMany({ where: { stream: { programId: "PG-EEP" } } })).map((m) => [m.code, m]));

  // ------------------------------------------------ modules on allocations, People Managers
  const allocs = await db.allocation.findMany({ where: { programId: "PG-EEP" }, include: { resource: true } });
  let abap = 0;
  for (const a of allocs) {
    if (a.moduleId) continue;
    const d = a.resource.designation ?? "";
    let code = MOD_BY_DESIG.find(([re]) => re.test(d))?.[1];
    if (!code && /ABAP|PI\/PO|PI PO/i.test(d)) code = ABAP_POOL[abap++ % ABAP_POOL.length];
    const mod = code ? eepMods.get(code) : undefined;
    if (mod) await db.allocation.update({ where: { resourceId_programId: { resourceId: a.resourceId, programId: a.programId } }, data: { moduleId: mod.id } });
  }
  // Module Leads manage their module's people; everyone else on EEP reports to the Program Manager.
  const leads = await db.module.findMany({ where: { leadId: { not: null } } });
  for (const a of await db.allocation.findMany({ where: { programId: "PG-EEP" }, include: { resource: true } })) {
    if (a.resource.managerId || a.resource.userId === users.manas) continue;
    const lead = leads.find((m) => m.id === a.moduleId)?.leadId;
    await db.resource.update({ where: { id: a.resourceId }, data: { managerId: lead && lead !== a.resource.userId ? lead : users.manas } });
  }
  // Sample users who are not on the workbook's resource list get a resource row, so they have a register line and timesheets.
  const extra: [string, string, string, string, string][] = [
    ["RES-ROHAN", "rohan", "Rohan Das", "SAP EWM Contractor", "EWM"], ["RES-ARVIND", "arvind", "Arvind Kumar", "Delivery Manager", ""],
  ];
  for (const [id, h, name, desig, mod] of extra) {
    await db.resource.upsert({ where: { id }, update: {}, create: { id, name, userId: users[h], designation: desig, resourceType: h === "rohan" ? "Contractor" : "Regular", location: "Office", managerId: users.manas, compType: h === "rohan" ? "HOURLY" : null } });
    await db.allocation.upsert({ where: { resourceId_programId: { resourceId: id, programId: "PG-EEP" } }, update: {}, create: { resourceId: id, programId: "PG-EEP", pct: 100, moduleId: mod ? eepMods.get(mod)?.id : null } });
  }

  // ------------------------------------------------ holidays (India + Ethiopia, sample)
  const hol: [string, string, string][] = [
    ["2026-10-02", "Gandhi Jayanti", "ALL"], ["2026-10-20", "Diwali", "ALL"], ["2026-11-24", "Guru Nanak Jayanti", "ALL"],
    ["2026-12-25", "Christmas", "ALL"], ["2027-01-01", "New Year", "ALL"], ["2027-01-07", "Ethiopian Christmas", "ALL"], ["2027-01-26", "Republic Day", "ALL"],
  ];
  for (const [d, name, location] of hol) await db.holiday.upsert({ where: { date_location: { date: day(d), location } }, update: {}, create: { date: day(d), name, location } });
  const holSet = new Set(hol.map((h) => h[0]));

  // ------------------------------------------------ attendance: this month and last month up to yesterday
  const people = await db.resource.findMany({ where: { allocations: { some: {} }, NOT: { name: { startsWith: "Open Position" } } } });
  if (!(await db.attendance.count())) {
    const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
    const prev = m === 1 ? monthDays(y - 1, 12) : monthDays(y, m - 1);
    const days = [...prev, ...monthDays(y, m)].filter((d) => d < today && !isWeekend(d) && !holSet.has(d));
    const rows: { resourceId: string; date: Date; code: string; source: string; markedById: string | null; at: Date }[] = [];
    for (const p of people) {
      const style = hash(p.id) % 10; // a few people mark rarely, some prefer WFH
      for (const d of days) {
        const h = hash(p.id + d) % 100;
        if (style === 0 && h < 30) continue; // forgets to mark
        if (h > 96) continue; // not marked = absent
        const code = h < (style < 3 ? 45 : 64) ? "WFO" : h < 86 ? "WFH" : h < 90 ? "CS" : h < 94 ? "L" : "HL";
        rows.push({ resourceId: p.id, date: day(d), code, source: "SELF", markedById: p.userId, at: new Date(day(d).getTime() + (3 + (h % 4)) * 36e5) });
      }
    }
    await db.attendance.createMany({ data: rows, skipDuplicates: true });
    // A few manager corrections, logged.
    for (const p of people.slice(0, 6)) {
      const d = days[hash(p.id) % days.length];
      const old = await db.attendance.findUnique({ where: { resourceId_date: { resourceId: p.id, date: day(d) } } });
      await db.attendance.upsert({ where: { resourceId_date: { resourceId: p.id, date: day(d) } }, update: { code: "WFO", source: "MANAGER", markedById: users.manas }, create: { resourceId: p.id, date: day(d), code: "WFO", source: "MANAGER", markedById: users.manas } });
      await db.attendanceChange.create({ data: { resourceId: p.id, date: day(d), fromCode: old?.code ?? null, toCode: "WFO", byId: users.manas } });
    }
    // Today: a few already marked.
    for (const p of people.filter((x) => hash(x.id + today) % 3 === 0).slice(0, 25))
      await db.attendance.create({ data: { resourceId: p.id, date: day(today), code: hash(p.id) % 4 === 0 ? "WFH" : "WFO", source: "SELF", markedById: p.userId } });
  }

  // ------------------------------------------------ leave and WFH requests
  const byName = async (n: string) => db.resource.findFirst({ where: { name: { startsWith: n } } });
  if (!(await db.leaveRequest.count())) {
    const kul = await byName("Kuldeep"), shiv = await byName("Shivam Kumar"), umar = await byName("Umar"), rohan = await db.resource.findUnique({ where: { id: "RES-ROHAN" } });
    const sick = people.find((p) => !p.userId && hash(p.id) % 7 === 1);
    const cover = people.find((p) => p.id !== sick?.id && !p.userId);
    if (kul) await db.leaveRequest.create({ data: { resourceId: kul.id, type: "LEAVE", leaveType: "EARNED", from: day(addDaysIso(today, 6)), to: day(addDaysIso(today, 13)), reason: "Year-end family trip", coverId: cover?.id, createdAt: day(addDaysIso(today, -3)) } });
    if (shiv) await db.leaveRequest.create({ data: { resourceId: shiv.id, type: "WFH", from: day(addDaysIso(today, 4)), to: day(addDaysIso(today, 5)), reason: "Internet installation at the new flat" } });
    if (rohan) await db.leaveRequest.create({ data: { resourceId: rohan.id, type: "LEAVE", leaveType: "CASUAL", from: day(addDaysIso(today, 2)), to: day(addDaysIso(today, 2)), halfDay: true, reason: "Bank work", recommendedById: users.umar, recommendedAt: new Date() } });
    if (sick) {
      await db.leaveRequest.create({ data: { resourceId: sick.id, type: "LEAVE", leaveType: "SICK", from: day(today), to: day(addDaysIso(today, 1)), reason: "Fever", coverId: cover?.id, status: "APPROVED", decidedById: users.manas, decidedAt: new Date() } });
      for (const d of [today, addDaysIso(today, 1)].filter((x) => !isWeekend(x)))
        await db.attendance.upsert({ where: { resourceId_date: { resourceId: sick.id, date: day(d) } }, update: { code: "L", source: "REQUEST" }, create: { resourceId: sick.id, date: day(d), code: "L", source: "REQUEST", markedById: users.manas } });
    }
    if (umar) await db.attendance.upsert({ where: { resourceId_date: { resourceId: umar.id, date: day(today) } }, update: { code: "WFH" }, create: { resourceId: umar.id, date: day(today), code: "WFH", source: "SELF", markedById: users.umar } });
  }

  // ------------------------------------------------ staffing statuses, bench, resource requests
  if (!(await db.resourceRequest.count())) {
    const pool = people.filter((p) => !p.userId).sort((a, b) => hash(a.id) - hash(b.id));
    const [notice, longLeave, bench1, bench2] = pool;
    let req = 0;
    const ref = () => formatRef(2001, "REQ", ++req);
    if (notice) {
      await db.resource.update({ where: { id: notice.id }, data: { status: "NOTICE", lastDay: day(addDaysIso(today, 24)), statusNote: "Resigned, joining another firm" } });
      await db.resourceRequest.create({ data: { ref: ref(), programId: "PG-EEP", type: "REPLACEMENT", replacesId: notice.id, designation: notice.designation ?? "Consultant", pct: 100, needBy: day(addDaysIso(today, 17)), reason: `${notice.name} resigned; one week of handover wanted.`, raisedById: users.manas, status: "SOURCING", recruiterId: users.ananya, createdAt: day(addDaysIso(today, -5)) } });
      await db.staffLog.create({ data: { resourceId: notice.id, byId: users.manas, what: `Resigned. Notice period until ${addDaysIso(today, 24)}. Replacement ${formatRef(2001, "REQ", 1)} raised.`, at: day(addDaysIso(today, -5)) } });
    }
    if (longLeave) {
      await db.resource.update({ where: { id: longLeave.id }, data: { status: "LONG_LEAVE", leaveFrom: day(addDaysIso(today, 10)), leaveTo: day(addDaysIso(today, 52)), statusNote: "Maternity / paternity leave (sample)" } });
      await db.resourceRequest.create({ data: { ref: ref(), programId: "PG-EEP", type: "BACKFILL", replacesId: longLeave.id, designation: longLeave.designation ?? "Consultant", pct: 50, needBy: day(addDaysIso(today, 10)), reason: "Six weeks of temporary backfill.", raisedById: users.manas, createdAt: day(addDaysIso(today, -2)) } });
    }
    await db.resourceRequest.create({ data: { ref: ref(), programId: "PG-EEP", type: "NEW", designation: "SAP EWM Consultant", pct: 100, needBy: day(addDaysIso(today, 21)), reason: "CR-021 SCADA feeds need one more EWM consultant from January.", raisedById: users.manas, createdAt: day(addDaysIso(today, -1)) } });
    await db.sequence.upsert({ where: { programId_code: { programId: "PG-EEP", code: "REQ" } }, update: { next: req + 1 }, create: { programId: "PG-EEP", code: "REQ", next: req + 1 } });
    for (const [b, why, ago] of [[bench1, "Released from FMCG S/4 Wave 1", 12], [bench2, "Module went live", 30]] as const) {
      if (!b) continue;
      await db.allocation.deleteMany({ where: { resourceId: b.id } });
      await db.resource.update({ where: { id: b.id }, data: { status: "BENCH", benchFrom: day(addDaysIso(today, -ago)), statusNote: why } });
      await db.staffLog.create({ data: { resourceId: b.id, byId: users.manas, what: `Released from EEP: ${why}. Now on the bench.`, at: day(addDaysIso(today, -ago)) } });
    }
  }

  // ------------------------------------------------ timesheets (last 4 weeks)
  if (!(await db.timesheet.count())) {
    const thisWeek = weekStart(today);
    const weeks = [-21, -14, -7, 0].map((n) => addDaysIso(thisWeek, n));
    const plan: [string, number, string][] = [
      ["RES-ROHAN", 0, "PROCESSED"], ["RES-ROHAN", 1, "PROCESSED"], ["RES-ROHAN", 2, "HR_VERIFIED"], ["RES-ROHAN", 3, "DRAFT"],
      ["RES-035", 2, "PM_APPROVED"], ["RES-035", 3, "DRAFT"], ["RES-019", 2, "PM_APPROVED"], ["RES-008", 1, "HR_VERIFIED"], ["RES-008", 2, "SUBMITTED"],
    ];
    const extraSub = people.filter((p) => !p.userId).slice(0, 4).map((p) => [p.id, 2, "SUBMITTED"] as [string, number, string]);
    const rej = people.filter((p) => !p.userId)[5];
    const all = [...plan, ...extraSub, ...(rej ? [[rej.id, 1, "REJECTED"] as [string, number, string]] : [])];
    const by: Record<string, [string, string]> = { SUBMIT: ["", ""], APPROVE: [users.manas, "Manas Pradhan"], VERIFY: [users.ananya, "Ananya Rath"], PROCESS: [users.neha, "Neha Kapoor"] };
    let n = 0;
    for (const [rid, wi, st] of all) {
      const r = await db.resource.findUnique({ where: { id: rid } });
      if (!r) continue;
      const wk = weeks[wi];
      const tasks = r.userId ? await db.task.findMany({ where: { kind: "TASK", ownerId: r.userId }, take: 3, orderBy: { plannedEnd: "asc" } }) : [];
      const s = await db.timesheet.create({
        data: { ref: formatRef(2001, "TS", ++n), resourceId: rid, programId: "PG-EEP", weekStart: day(wk), status: st, payBatch: st === "PROCESSED" ? `PAY-${wk.slice(0, 7)}-${Number(wk.slice(8)) > 15 ? 2 : 1}` : null },
      });
      const lines = tasks.length ? tasks.map((t) => ({ taskId: t.id as string | null, category: null as string | null })) : [{ taskId: null, category: "Meeting or Workshop" }];
      lines.push({ taskId: null, category: "Internal (Non-Billable)" });
      await db.timesheetLine.createMany({
        data: lines.map((l, i) => ({ timesheetId: s.id, ...l, sortOrder: i, hours: [0, 1, 2, 3, 4, 5].map((d) => (i === lines.length - 1 ? (d === 4 ? 1 : 0) : d < 5 ? Math.max(0, (8 - 1) / (lines.length - 1) + ((hash(rid + wk + i + d) % 5) - 2) * 0.5) : 0)) })),
      });
      const chain = ["SUBMIT", "APPROVE", "VERIFY", "PROCESS"].slice(0, ["DRAFT", "SUBMITTED", "PM_APPROVED", "HR_VERIFIED", "PROCESSED"].indexOf(st));
      await db.timesheetLog.create({ data: { timesheetId: s.id, byName: "Pulse", action: "CREATED", at: day(wk), comment: `Draft from ${tasks.length} planned task(s)` } });
      for (const [i, a] of chain.entries())
        await db.timesheetLog.create({ data: { timesheetId: s.id, action: a, byId: by[a][0] || r.userId, byName: by[a][1] || r.name, at: new Date(day(addDaysIso(wk, 7 + i * 2)).getTime() + (a === "SUBMIT" ? 4 * 36e5 : 0)) } });
      if (st === "REJECTED") {
        await db.timesheetLog.create({ data: { timesheetId: s.id, action: "SUBMIT", byName: r.name, at: day(addDaysIso(wk, 7)) } });
        await db.timesheetLog.create({ data: { timesheetId: s.id, action: "REJECT", byId: users.manas, byName: "Manas Pradhan", at: day(addDaysIso(wk, 8)), comment: "Friday shows hours on a public holiday. Please correct." } });
      }
    }
    await db.sequence.upsert({ where: { programId_code: { programId: "PG-EEP", code: "TS" } }, update: { next: n + 1 }, create: { programId: "PG-EEP", code: "TS", next: n + 1 } });
  }

  // ------------------------------------------------ HR: JDs, candidates, interviews, targets
  await db.hrTarget.upsert({ where: { id: "CURRENT" }, update: {}, create: { id: "CURRENT", quarter: "Q4 FY27 (Jan to Mar 2027)", hires: 12, tatDays: 35, utilPct: 85, benchPct: 5 } });
  if (!(await db.jobDescription.count())) {
    const jds = [
      ["JD-001", "SAP EWM Consultant", "Consultant", "5 to 8 years", "Bhubaneswar / Addis Ababa", "EWM, RF, S/4HANA, MM integration", "Design and configure EWM inbound, outbound and stock processes; run UAT with key users; write FSDs."],
      ["JD-002", "SAP ABAP Developer", "Developer", "3 to 6 years", "Bhubaneswar", "ABAP, CDS, OData, RAP", "Build RICEFW objects from FSDs, unit test, support UAT and transports."],
      ["JD-003", "SAP Finance Consultant", "Consultant", "6 to 10 years", "Addis Ababa", "FI, CO, PS integration", "Own finance design for public sector budgets and asset accounting."],
    ];
    for (const [ref, title, designation, experience, location, skills, summary] of jds) await db.jobDescription.create({ data: { ref, title, designation, experience, location, skills, summary } });
    await db.orgSequence.upsert({ where: { code: "JD" }, update: { next: 4 }, create: { code: "JD", next: 4 } });
    const reqs = await db.resourceRequest.findMany({ orderBy: { ref: "asc" } });
    const cands: [string, string, string, number, string, string, number][] = [
      ["Ravi Sahu", "SAP EWM Consultant", "EWM, RF, S/4", 6, "LinkedIn", "L1", 0], ["Meera Iyer", "SAP EWM Consultant", "EWM, TM", 7, "Referral", "CLIENT", 0],
      ["Abdul Rahman", "SAP EWM Consultant", "EWM, MM", 5, "Naukri", "SCREENING", 2], ["Tsion Girma", "SAP Consultant", "MM, EWM", 4, "Agency", "SOURCED", 2],
      ["Karan Mehta", "SAP ABAP Developer", "ABAP, CDS", 4, "Naukri", "OFFER", 1], ["Pooja Das", "SAP ABAP Developer", "ABAP, OData", 3, "Careers Page", "L2", 1],
    ];
    let c = 0;
    for (const [name, designation, skills, experience, source, stage, ri] of cands) {
      const cand = await db.candidate.create({ data: { ref: `CAND-${String(++c).padStart(4, "0")}`, name, designation, skills, experience, source, stage, requestId: reqs[ri]?.id ?? null, recruiterId: users.ananya, location: c % 2 ? "Bhubaneswar" : "Addis Ababa" } });
      if (["L1", "L2", "CLIENT"].includes(stage))
        await db.interview.create({ data: { candidateId: cand.id, round: stage, at: new Date(day(addDaysIso(today, c % 3 === 0 ? -2 : 1)).getTime() + 5 * 36e5), panel: ["Umar Shehzad Aslam", "Manas Pradhan"], mode: "VIDEO" } });
    }
    await db.orgSequence.upsert({ where: { code: "CAND" }, update: { next: c + 1 }, create: { code: "CAND", next: c + 1 } });
  }
}
