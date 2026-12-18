/* eslint-disable @typescript-eslint/no-explicit-any -- seed reads untyped JSON from the EEP workbook extract */
/* Seeds a dev database with the EEP sample (prisma/seed-data/eep-sample.json)
   and the 14 sample users from the v1 prototype. Dev only: the shared password
   comes from SEED_PASSWORD (default Pulse@2026). */
import { PrismaClient, Role, TaskStatus, TaskSide } from "@prisma/client";
import bcrypt from "bcryptjs";
import fs from "node:fs";
import path from "node:path";

const db = new PrismaClient();
const d = JSON.parse(fs.readFileSync(path.join(__dirname, "seed-data/eep-sample.json"), "utf8"));
const day = (s?: string | null) => (s ? new Date(s + "T00:00:00Z") : null);

const USERS: [string, string, Role, string][] = [
  ["Rajiv Menon", "rajiv", "CEO", "Chief Executive Officer"],
  ["Neha Kapoor", "neha", "CFO", "Chief Financial Officer"],
  ["Sanjay Rao", "sanjay", "ADMIN", "Administrator"],
  ["Vikram Sethi", "vikram", "PORTFOLIO_MGR", "Portfolio Manager"],
  ["Manas Pradhan", "manas", "PROGRAM_MGR", "Program Manager"],
  ["Arvind Kumar", "arvind", "DELIVERY_MGR", "Delivery Manager"],
  ["Umar Farooq", "umar", "MODULE_LEAD", "Module Lead MM"],
  ["Shivam Kumar", "shivam", "ENGINEER", "Engineer"],
  ["Rohan Das", "rohan", "CONTRACTOR", "Contractor"],
  ["Deepa Mishra", "deepa", "HR_HEAD", "Head of HR"],
  ["Ananya Rath", "ananya", "HR_EXEC", "Recruiter"],
  ["Abebe Tadesse", "abebe", "CUST_SPONSOR", "Customer Sponsor"],
  ["Selam Bekele", "selam", "CUST_PM", "Customer Project Manager"],
  ["Dawit Haile", "dawit", "CUST_RESOURCE", "Customer Resource"],
];

async function main() {
  const hash = await bcrypt.hash(process.env.SEED_PASSWORD || "Pulse@2026", 10);
  for (const p of d.portfolio) await db.portfolio.upsert({ where: { id: p.id }, update: {}, create: { id: p.id, name: p.name, industry: p.industry } });
  for (const c of d.customer) await db.customer.upsert({ where: { id: c.id }, update: {}, create: { id: c.id, name: c.name, short: c.short } });
  for (const g of d.program)
    await db.program.upsert({
      where: { id: g.id }, update: {},
      create: { id: g.id, number: 2001, code: g.code, name: g.name, type: g.type, portfolioId: g.portfolio_id, customerId: g.customer_id,
        reportDate: day(g.report_date), ragGreen: g.rag_thresholds?.green ?? -0.05, ragAmber: g.rag_thresholds?.amber ?? -0.15 },
    });
  for (const s of d.stream) await db.stream.upsert({ where: { id: s.id }, update: {}, create: { id: s.id, programId: s.program_id, name: s.name, weightPct: s.weight_pct ?? 0 } });
  for (const m of d.module) await db.module.upsert({ where: { id: m.id }, update: {}, create: { id: m.id, streamId: m.stream_id, code: m.code, name: m.name, weightPct: m.weight_pct ?? 0 } });
  for (const m of d.milestone)
    await db.milestone.upsert({ where: { id: m.id }, update: {}, create: { id: m.id, programId: m.program_id, streamId: m.stream_id, code: m.code, name: m.name, due: day(m.due), status: m.status } });
  for (const f of d.frd) await db.frd.upsert({ where: { id: f.id }, update: {}, create: { id: f.id, moduleId: f.module_id, title: f.title, version: f.version } });
  for (const g of d.gap)
    await db.gap.upsert({ where: { id: g.id }, update: {}, create: { id: g.id, frdId: g.frd_id, gapCode: g.gap_code, title: g.title, milestoneId: g.milestone_id, stage: g.stage || "NOT_STARTED", owner: g.owner } });

  // tasks: parents before children; depth from the parent chain
  const byId = new Map<string, any>(d.task.map((t: any) => [t.id, t]));
  const depth = (t: any): number => (t.parent_id && byId.has(t.parent_id) ? 1 + depth(byId.get(t.parent_id)) : 0);
  const tasks = [...d.task].sort((a: any, b: any) => depth(a) - depth(b));
  let seq = 0;
  for (const t of tasks) {
    const isTask = t.kind !== "SECTION";
    await db.task.upsert({
      where: { id: t.id }, update: {},
      create: {
        id: t.id, ref: isTask ? `2001-TSK-${String(++seq).padStart(4, "0")}` : null,
        parentId: t.parent_id && byId.has(t.parent_id) ? t.parent_id : null, depth: Math.min(depth(t), 2),
        moduleId: t.module_id, milestoneId: t.milestone_id || null, kind: t.kind || "TASK", itemType: t.item_type || "TASK",
        title: t.title, detail: t.detail, ownerName: t.owner_name, side: (t.side as TaskSide) || "INTERNAL",
        plannedStart: day(t.planned_start), plannedEnd: day(t.planned_end), actualStart: day(t.actual_start), actualEnd: day(t.actual_end),
        pctComplete: t.pct_complete ?? 0, status: (t.status as TaskStatus) || "NOT_STARTED", sortOrder: t.src_row_no ?? 0,
      },
    });
  }
  await db.sequence.upsert({ where: { programId_code: { programId: "PG-EEP", code: "TSK" } }, update: {}, create: { programId: "PG-EEP", code: "TSK", next: seq + 1 } });
  for (const tg of d.task_gap) await db.taskGap.upsert({ where: { taskId_gapId: { taskId: tg.task_id, gapId: tg.gap_id } }, update: {}, create: { taskId: tg.task_id, gapId: tg.gap_id } }).catch(() => {});
  for (const x of d.dependency)
    await db.dependency.upsert({ where: { id: x.id }, update: {}, create: { id: x.id, programId: x.program_id, module: x.module, description: x.description, itemsCovered: x.items_covered, ownerSide: x.owner_side, owner: x.owner, neededBy: day(x.needed_by), status: x.status || "OPEN" } });
  for (const r of d.risk)
    await db.risk.upsert({ where: { id: r.id }, update: {}, create: { id: r.id, programId: r.program_id, area: r.area, title: r.title, severity: r.severity, impact: r.impact, mitigation: r.mitigation } });

  for (const [name, handle, role, title] of USERS) {
    const isCust = role.startsWith("CUST_");
    const u = await db.user.upsert({
      where: { email: `${handle}@pulse.local` }, update: {},
      create: { email: `${handle}@pulse.local`, name, passwordHash: hash, orgRole: role, title, customerId: isCust ? "CU-EEP" : null },
    });
    await db.membership.upsert({ where: { userId_programId: { userId: u.id, programId: "PG-EEP" } }, update: {}, create: { userId: u.id, programId: "PG-EEP", role } });
  }
  console.log(`Seeded ${d.task.length} tasks, ${d.gap.length} gaps, ${USERS.length} users.`);
}

main().finally(() => db.$disconnect());
