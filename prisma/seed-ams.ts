/* AMS module seed (M3): EEP AMS contract with SLA policy and escalation matrix, sample AMS tickets and EEP UAT issues,
   rate card, and Change Board CRs in several stages. Ported from the AMS prototype (pulse-v1/js/ams.js); all values are
   SAMPLE data. Ticket times are relative to the moment the seed runs, so SLA states (On Track, At Risk, Breached) vary.
   Safe to run twice: skips when the EEP AMS program already has tickets. */
import type { PrismaClient, Role, TicketType } from "@prisma/client";
import { formatRef } from "../src/lib/refs";
import { DEFAULT_CALENDAR, DEFAULT_ESCALATION, DEFAULT_SLA, escalationLevel, slaState } from "../src/server/ams/sla";

const EEP = { id: "PG-EEP", number: 2001 };
const AMS = { id: "PG-EEP-AMS", number: 3001 };

export async function seedAms(db: PrismaClient) {
  const u = async (h: string) => db.user.findUniqueOrThrow({ where: { email: `${h}@pulse.local` } });
  const [umar, kuldeep, shivam, rohan, arvind, manas, selam, dawit, abebe] = await Promise.all(
    ["umar", "kuldeep", "shivam", "rohan", "arvind", "manas", "selam", "dawit", "abebe"].map(u),
  );

  // AMS modules (support streams) and the people who work the queue.
  const mods: [string, string, string | null][] = [
    ["MM", "Materials Management (MM)", umar.id], ["FIN", "Finance (FIN)", kuldeep.id], ["PS", "Project System (PS)", null],
    ["HCM", "Human Capital Management (HCM)", null], ["SD", "Sales and Distribution (SD)", null], ["EWM", "Extended Warehouse Management (EWM)", null],
    ["EAM", "Enterprise Asset Management (EAM)", null],
  ];
  for (const [code, name, lead] of mods)
    await db.module.upsert({ where: { id: `MOD-AMS-${code}` }, update: { leadId: lead }, create: { id: `MOD-AMS-${code}`, streamId: "ST-AMS-SUP", code, name, leadId: lead } });
  const members: [string, Role][] = [[umar.id, "MODULE_LEAD"], [kuldeep.id, "MODULE_LEAD"], [shivam.id, "ENGINEER"], [rohan.id, "CONTRACTOR"], [dawit.id, "CUST_RESOURCE"], [abebe.id, "CUST_SPONSOR"]];
  for (const [userId, role] of members)
    await db.membership.upsert({ where: { userId_programId: { userId, programId: AMS.id } }, update: {}, create: { userId, programId: AMS.id, role } });

  // Rate card (per hour). USD for the sample programs; INR rows match the prototype.
  const rates: [string, string, number, number][] = [
    ["SAP Functional Consultant", "USD", 45, 75], ["SAP Technical Consultant (ABAP)", "USD", 40, 70], ["Solution Architect", "USD", 70, 120], ["Project Manager", "USD", 60, 100],
    ["SAP Functional Consultant", "INR", 2400, 4000], ["SAP Technical Consultant (ABAP)", "INR", 2200, 3800], ["Solution Architect", "INR", 4000, 6500], ["Project Manager", "INR", 3500, 5500],
  ];
  for (const [role, currency, costRate, billRate] of rates)
    await db.rateCard.upsert({ where: { role_currency: { role, currency } }, update: {}, create: { role, currency, costRate, billRate } });

  if (await db.ticket.count({ where: { programId: AMS.id } })) return;

  const contract = await db.amsContract.create({
    data: {
      id: "AMS-CON-EEP-GOLD", programId: AMS.id, name: "EEP AMS · Gold", slaTier: "Gold", model: "RESERVED_HOURS", reservedPerMonth: 400, carryForward: 36,
      overageRate: (await db.program.findUniqueOrThrow({ where: { id: AMS.id }, select: { currency: true } })).currency === "INR" ? 4200 : 55, utcOffsetMin: 180, dayStart: "09:00", dayEnd: "18:00", workDays: [1, 2, 3, 4, 5], mailbox: "eep-ams@support.orane.example",
      slaPolicies: { create: DEFAULT_SLA.map((s) => ({ ...s })) },
      escalation: { create: DEFAULT_ESCALATION.map((e) => ({ ...e, contactRole: e.contactRole as Role | null })) },
    },
  });
  const now = new Date();
  await db.amsHours.create({ data: { contractId: contract.id, hours: 300, at: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 8)), note: "Work logged earlier this month (sample)" } });

  const people = { "Selam Bekele": selam, "Dawit Haile": dawit, "Abebe Tadesse": abebe } as const;
  const engs = [umar, kuldeep, shivam, rohan];
  const seq: Record<string, number> = { INC: 1031, SR: 1031, UAT: 211 };
  const code = (t: TicketType) => (t === "INCIDENT" ? "INC" : t === "SR" ? "SR" : "UAT") as "INC" | "SR" | "UAT";

  async function ticket(o: { programId: string; number: number; type: TicketType; pr: string; mod: string; sub: string; desc: string; hoursAgo: number; st: string; by: keyof typeof people; ch: string; as: number; gapId?: string }) {
    const c = code(o.type);
    const ref = formatRef(o.number, c, seq[c]++);
    const at = new Date(+now - o.hoursAgo * 3600e3);
    const eng = engs[o.as % engs.length];
    const req = people[o.by];
    const isAms = o.programId === AMS.id;
    const done = ["RESOLVED", "CLOSED", "READY_FOR_RETEST"].includes(o.st);
    const paused = o.st === "AWAITING_CUSTOMER";
    const base = {
      status: o.st, priority: o.pr, createdAt: at, pausedMinutes: 0, pausedSince: paused ? new Date(+now - 2 * 3600e3) : null,
      resolvedAt: done ? new Date(+at + Math.min(o.hoursAgo * 0.6, 3) * 3600e3) : null,
      firstResponseAt: o.st !== "NEW" ? new Date(+at + 20 * 60e3) : null,
    };
    const s = slaState(base, DEFAULT_SLA, DEFAULT_CALENDAR, now);
    const lv = escalationLevel(s.pct, DEFAULT_ESCALATION.map((e) => ({ ...e })));
    const hrs = Math.round(((o.hoursAgo % 7) * 1.5) * 10) / 10;
    const t = await db.ticket.create({
      data: {
        ref, programId: o.programId, contractId: isAms ? contract.id : null, type: o.type,
        moduleId: isAms ? `MOD-AMS-${o.mod}` : `MOD-${o.mod}`, gapId: o.gapId ?? null, subject: o.sub, description: o.desc || null,
        raisedById: req.id, requesterName: req.name, requesterEmail: req.email, channel: o.ch, assigneeId: eng.id, ccEmails: isAms && o.by !== "Selam Bekele" ? [selam.email] : [],
        ...base, closedAt: o.st === "CLOSED" ? base.resolvedAt : null, hoursLogged: isAms ? hrs : 0,
        // Seeded tickets start with their notifications already sent, so the first page load does not email everyone.
        riskNotified: s.pct >= 75, breachNotified: s.pct > 100, escalatedTo: lv === "L1" ? null : lv,
        messages: {
          create: [
            { authorId: req.id, authorName: req.name, body: o.desc || o.sub, at },
            ...(o.st !== "NEW" ? [
              { authorId: eng.id, authorName: eng.name, body: "Looking into it. Will update within the hour.", at: new Date(+at + 20 * 60e3) },
              { authorId: eng.id, authorName: eng.name, internal: true, body: "Suspect the last transport changed the config. Checking with Basis.", at: new Date(+at + 45 * 60e3) },
            ] : []),
            ...(paused ? [{ authorId: eng.id, authorName: eng.name, body: "Status changed to Awaiting Customer. Please share the project number and a screenshot of the error.", at: base.pausedSince! }] : []),
          ],
        },
      },
    });
    if (isAms && hrs) await db.amsHours.create({ data: { contractId: contract.id, ticketId: t.id, userId: eng.id, hours: hrs, at: new Date(+at + 3600e3) } });
    return t;
  }

  const L: [TicketType, string, string, string, string, number, string, keyof typeof people, string][] = [
    ["INCIDENT", "P1", "MM", "GR posting fails for all POs in plant 1100", "Error M7 021 after last night's transport.", 0.6, "IN_PROGRESS", "Selam Bekele", "PHONE"],
    ["INCIDENT", "P2", "FIN", "Payment run F110 stopped at proposal", "Proposal list empty for vendor group EEP-LOCAL.", 5, "IN_PROGRESS", "Dawit Haile", "PORTAL"],
    ["SR", "P3", "HCM", "Create 14 new positions in org unit Transmission", "List attached.", 20, "NEW", "Selam Bekele", "EMAIL"],
    ["INCIDENT", "P2", "PS", "WBS settlement error for project EEP-HYD-07", "KO88 shows error KD 506.", 9, "AWAITING_CUSTOMER", "Dawit Haile", "PORTAL"],
    ["SR", "P4", "SD", "Add new customer group for rural co-ops", "Needs pricing condition too.", 50, "IN_PROGRESS", "Selam Bekele", "IN_APP"],
    ["INCIDENT", "P3", "EWM", "RF gun session times out in warehouse 2", "Started after Basis patch.", 30, "IN_PROGRESS", "Dawit Haile", "PHONE"],
    ["SR", "P3", "MM", "Extend 230 materials to new storage location", "File uploaded.", 70, "RESOLVED", "Selam Bekele", "EMAIL"],
    ["INCIDENT", "P1", "FIN", "Bank statement upload failing (CBE)", "MT940 file rejected.", 3.5, "RESOLVED", "Abebe Tadesse", "PHONE"],
    ["SR", "P3", "PS", "Report: budget vs actual by funding source", "Needed for board meeting.", 26, "IN_PROGRESS", "Abebe Tadesse", "PORTAL"],
    ["INCIDENT", "P4", "EAM", "Notification long text cut at 132 characters", "", 96, "NEW", "Dawit Haile", "IN_APP"],
    ["SR", "P2", "HCM", "Payroll: new allowance wage type for field staff", "Effective January payroll.", 14, "IN_PROGRESS", "Selam Bekele", "EMAIL"],
    ["INCIDENT", "P3", "MM", "Release strategy not triggered for service POs", "", 40, "IN_PROGRESS", "Selam Bekele", "PORTAL"],
  ];
  const ams = [];
  for (const [i, x] of L.entries())
    ams.push(await ticket({ programId: AMS.id, number: AMS.number, type: x[0], pr: x[1], mod: x[2], sub: x[3], desc: x[4], hoursAgo: x[5], st: x[6], by: x[7], ch: x[8], as: i }));

  // UAT issues on the EEP project, against Gaps in or near UAT.
  const gaps = await db.gap.findMany({ where: { frd: { module: { stream: { programId: EEP.id } } } }, include: { frd: { include: { module: true } } }, orderBy: { gapCode: "asc" }, take: 8 });
  const U: [string, string, string][] = [
    ["P2", "Amount field rounds wrong in approval screen", "TRIAGE"], ["P3", "Missing field on print form", "FIXING"], ["P3", "Workflow mail goes to old approver", "READY_FOR_RETEST"],
    ["P1", "Posting blocked after approval", "FIXING"], ["P4", "Label typo on Amharic screen", "NEW"], ["P2", "Report totals do not match ledger", "TRIAGE"],
    ["P3", "Button greyed out for key user", "CLOSED"], ["P4", "Slow search on F4 help", "READY_FOR_RETEST"],
  ];
  for (const [i, g] of gaps.entries())
    await ticket({ programId: EEP.id, number: EEP.number, type: "UAT_ISSUE", pr: U[i][0], mod: g.frd.module.code, sub: U[i][1], desc: `Found during UAT of ${g.gapCode}. Screenshot sent by email.`, hoursAgo: 10 + i * 17, st: U[i][2], by: "Dawit Haile", ch: "IN_APP", as: i + 2, gapId: g.id });

  for (const [c, n] of Object.entries(seq)) {
    const programId = c === "UAT" ? EEP.id : AMS.id;
    await db.sequence.upsert({ where: { programId_code: { programId, code: c } }, update: { next: n }, create: { programId, code: c, next: n } });
  }

  // ---------------------------------------------------------------- Change Board
  // CRs are priced in the program's currency (both sample programs use the same one).
  const cur = (await db.program.findUniqueOrThrow({ where: { id: EEP.id }, select: { currency: true } })).currency;
  const rateOf = Object.fromEntries((await db.rateCard.findMany({ where: { currency: cur } })).map((r) => [r.role, r]));
  const money = (inr: number, usdAmount: number) => (cur === "INR" ? inr : usdAmount);
  const FC = "SAP Functional Consultant", TC = "SAP Technical Consultant (ABAP)";
  const d = (daysAgo: number) => new Date(+now - daysAgo * 864e5);
  type A = { step: string; by: typeof manas; role: Role; decision?: string; daysAgo: number };
  async function cr(o: {
    programId: string; number: number; n: number; title: string; reason: string; mod: string; stage: string; billing: string; pricing?: string; fixed?: number;
    effort: [string, number][]; days?: number; impact?: string; source: string; sourceRef?: string; ticketId?: string; ms?: string; offAt?: string;
    co?: string; inv?: string; appr?: A[]; log: [number, string, string][]; by: string;
  }) {
    const amount = o.pricing === "FIXED" ? o.fixed ?? 0 : o.effort.reduce((a, [r, h]) => a + h * Number(rateOf[r].billRate), 0);
    await db.changeRequest.create({
      data: {
        ref: formatRef(o.number, "CR", o.n), programId: o.programId, moduleId: `${o.programId === AMS.id ? "MOD-AMS-" : "MOD-"}${o.mod}`, milestoneId: o.ms ?? null,
        ticketId: o.ticketId ?? null, title: o.title, reason: o.reason, source: o.source, sourceRef: o.sourceRef ?? null, requestedByName: o.by, stage: o.stage,
        offAtStage: o.offAt ?? null, billing: o.billing, pricing: o.pricing ?? "TM", fixedPrice: o.fixed ?? null, scheduleImpactDays: o.days ?? 0, impact: o.impact ?? null,
        changeOrderNo: o.co ?? null, changeOrderAt: o.co ? d(18) : null, invoiceNo: o.inv ?? null, invoiceAmount: o.inv ? amount : null, invoicedAt: o.inv ? d(3) : null,
        createdAt: d(o.log[0][0]),
        efforts: { create: o.effort.map(([role, hours]) => ({ role, hours, costRate: rateOf[role].costRate, billRate: rateOf[role].billRate })) },
        approvals: { create: (o.appr ?? []).map((a) => ({ step: a.step, approverRole: a.role, approverId: a.by.id, approverName: a.by.name, decision: a.decision ?? "APPROVED", at: d(a.daysAgo) })) },
        log: { create: o.log.map(([ago, who, text]) => ({ at: d(ago), who, text })) },
      },
    });
  }
  const PM = manas.name, DM = arvind.name;
  await cr({ programId: EEP.id, number: EEP.number, n: 17, title: "Multi-currency bank reconciliation", reason: "EEP treasury wants USD and EUR accounts reconciled in SAP.", mod: "FIN", stage: "DEFERRED", offAt: "CUSTOMER_APPROVAL", billing: "BILLABLE", effort: [[FC, 96]], source: "CUSTOMER_REQUEST", by: "EEP Treasury", ms: "MS-SAP-M4",
    appr: [{ step: "INTERNAL", by: arvind, role: "DELIVERY_MGR", daysAgo: 15 }], log: [[20, "Selam Bekele", "Requested by the customer"], [16, DM, "impact assessed: 96 h"], [15, DM, "approved internally"], [14, selam.name, "deferred · moved to the next budget year"]] });
  await cr({ programId: EEP.id, number: EEP.number, n: 18, title: "Asset revaluation report by region", reason: "Finance needs revaluation figures per region for the annual report.", mod: "FIN", stage: "CONTRACT_UPDATE", billing: "BILLABLE", effort: [[FC, 50], [TC, 30]], source: "CUSTOMER_REQUEST", by: "Abebe Tadesse", ms: "MS-SAP-M4",
    appr: [{ step: "INTERNAL", by: manas, role: "PROGRAM_MGR", daysAgo: 12 }, { step: "CUSTOMER", by: selam, role: "CUST_PM", daysAgo: 9 }], log: [[16, PM, "Raised"], [13, DM, "impact assessed: 80 h"], [12, PM, "approved internally"], [9, selam.name, "approved by the customer"]] });
  await cr({ programId: EEP.id, number: EEP.number, n: 20, title: "Vendor evaluation report with weighted scoring", reason: "Procurement asked for a scorecard after go-live.", mod: "MM", stage: "INVOICED", billing: "BILLABLE", pricing: "FIXED", fixed: money(240000, 5200), effort: [[FC, 40], [TC, 20]], source: "CUSTOMER_REQUEST", by: "EEP Procurement", ms: "MS-SAP-M3", co: "EEP-CO-05", inv: "INV-2001-0141",
    appr: [{ step: "INTERNAL", by: arvind, role: "DELIVERY_MGR", daysAgo: 36 }, { step: "CUSTOMER", by: selam, role: "CUST_PM", daysAgo: 30 }, { step: "ACCEPTANCE", by: selam, role: "CUST_PM", decision: "ACCEPTED", daysAgo: 6 }],
    log: [[43, "Selam Bekele", "Requested by the customer"], [40, DM, "impact assessed: 60 h, fixed price"], [36, DM, "approved internally"], [30, selam.name, "approved by the customer"], [28, PM, "change order EEP-CO-05 recorded"], [6, selam.name, "accepted"], [3, PM, "invoice INV-2001-0141 raised"]] });
  await cr({ programId: EEP.id, number: EEP.number, n: 21, title: "Payroll report: overtime by cost centre", reason: "HR wants overtime split by cost centre each month.", mod: "HCM", stage: "CUSTOMER_APPROVAL", billing: "BILLABLE", effort: [[FC, 70], [TC, 50]], days: 14, impact: "HCM reporting release moves two weeks.", source: "CUSTOMER_REQUEST", by: "EEP HR", ms: "MS-SAP-M5",
    appr: [{ step: "INTERNAL", by: manas, role: "PROGRAM_MGR", daysAgo: 3 }], log: [[8, "Selam Bekele", "Requested by the customer"], [5, DM, "impact assessed: 120 h, +14 days"], [3, PM, "approved internally"]] });
  await cr({ programId: EEP.id, number: EEP.number, n: 22, title: "Pallet label printing for new warehouse zone", reason: "New zone needs SSCC labels on the RF flow.", mod: "EWM", stage: "CUSTOMER_ACCEPTANCE", billing: "BILLABLE", effort: [[TC, 48]], source: "CUSTOMER_REQUEST", by: "EEP Logistics", ms: "MS-SAP-M3", co: "EEP-CO-06",
    appr: [{ step: "INTERNAL", by: arvind, role: "DELIVERY_MGR", daysAgo: 22 }, { step: "CUSTOMER", by: selam, role: "CUST_PM", daysAgo: 19 }], log: [[26, "Selam Bekele", "Requested by the customer"], [23, DM, "impact assessed: 48 h"], [22, DM, "approved internally"], [19, selam.name, "approved by the customer"], [17, PM, "change order EEP-CO-06 recorded"], [2, DM, "delivered; customer acceptance requested"]] });
  await cr({ programId: EEP.id, number: EEP.number, n: 26, title: "Mobile push notifications for asset inspections", reason: "Field teams miss inspection due dates.", mod: "EAM", stage: "INTERNAL_APPROVAL", billing: "BILLABLE", pricing: "FIXED", fixed: money(650000, 32000), effort: [[FC, 60], [TC, 100]], days: 10, impact: "Adds about 2 weeks to the EAM mobile release.", source: "CUSTOMER_REQUEST", by: "EEP Asset Team", ms: "MS-SAP-M5",
    log: [[7, "Selam Bekele", "Requested by the customer"], [3, DM, "impact assessed: 160 h, fixed price, +10 days; sent for internal approval"]] });
  // AMS CRs: one converted from a ticket and waiting for the customer, one just raised.
  const release = ams[11];
  await db.ticket.update({ where: { id: release.id }, data: { status: "CONVERTED_TO_CR", messages: { create: { authorId: arvind.id, authorName: DM, body: `Converted to ${formatRef(AMS.number, "CR", 19)}. The Change Board will assess impact and price; the SLA clock has stopped.` } } } });
  await cr({ programId: AMS.id, number: AMS.number, n: 19, title: "Release strategy for service POs (new approval levels)", reason: `${release.ref} traced to a missing design: needs new release codes.`, mod: "MM", stage: "CUSTOMER_APPROVAL", billing: "RESERVED_HOURS", effort: [[FC, 40]], source: "AMS_TICKET", sourceRef: release.ref, ticketId: release.id, by: selam.name,
    appr: [{ step: "INTERNAL", by: arvind, role: "DELIVERY_MGR", daysAgo: 2 }], log: [[3, DM, `Raised from ticket ${release.ref}`], [2, DM, "impact assessed: 40 h from reserved hours; approved internally"]] });
  const coop = ams[4];
  await cr({ programId: AMS.id, number: AMS.number, n: 25, title: "Pricing condition for rural co-op customer group", reason: `From ticket ${coop.ref}: the new customer group also needs its own pricing.`, mod: "SD", stage: "IMPACT_ASSESSMENT", billing: "RESERVED_HOURS", effort: [], source: "AMS_TICKET", sourceRef: coop.ref, ticketId: coop.id, by: selam.name,
    log: [[1, DM, `Raised from ticket ${coop.ref}`]] });
  await db.sequence.upsert({ where: { programId_code: { programId: EEP.id, code: "CR" } }, update: { next: 27 }, create: { programId: EEP.id, code: "CR", next: 27 } });
  await db.sequence.upsert({ where: { programId_code: { programId: AMS.id, code: "CR" } }, update: { next: 26 }, create: { programId: AMS.id, code: "CR", next: 26 } });
  await db.sequence.upsert({ where: { programId_code: { programId: EEP.id, code: "INV" } }, update: { next: 142 }, create: { programId: EEP.id, code: "INV", next: 142 } });

  await db.amsHeldEmail.create({ data: { contractId: contract.id, from: "tesfaye.g@gmail.example", subject: "Cannot log in to SAP after password reset", body: "Hello, since this morning I cannot log in. Please help. Tesfaye, EEP Hawassa office." } });
  console.log(`Seeded AMS: 1 contract, ${ams.length} AMS tickets, ${gaps.length} UAT issues, 8 change requests, ${rates.length} rate card rows.`);
}
