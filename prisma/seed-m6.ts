/* M6 sample data (meetings, access register, a service account, a welcome notification). Called at the end of
   seed.ts main(). Ported from pulse-v1/js/meet.js MT-101..103 and the vault artboard. Safe to run twice. */
import type { PrismaClient } from "@prisma/client";
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { formatRef } from "../src/lib/refs";

const at = (s: string) => new Date(s + ":00Z"); // floating wall-clock time, see src/server/meetings/recurrence.ts

export async function seedM6(db: PrismaClient) {
  if (await db.meeting.count()) return;
  const u = Object.fromEntries((await db.user.findMany({ select: { id: true, email: true } })).map((x) => [x.email.split("@")[0], x.id]));
  const eep = await db.program.findUniqueOrThrow({ where: { code: "EEP" } });
  let n = 0;
  const ref = () => formatRef(eep.number, "MTG", ++n);
  const meetings = [
    { programId: null, ref: null, title: "Orane Town Hall · December", category: "Town Hall", start: at("2026-12-11T16:00"), durationMin: 60, recurFreq: "MONTHLY",
      location: "Addis office + Teams", tags: ["Company", "All Staff"], notes: "Q3 results and hiring plan.\nRecognition: SAP team for the MM cut-over.\nQ&A: WFH policy, year-end leave.\n",
      who: ["rajiv", "neha", "vikram", "manas", "arvind", "deepa"], present: ["rajiv", "manas", "deepa"],
      actions: [["Publish the town hall deck to all staff", "deepa", "2026-12-14", true], ["Share the revised leave calendar", "ananya", "2026-12-19", false]] },
    { programId: eep.id, ref: ref(), title: "MM Module Review · GR and Invoice Issues", category: "Review", start: at("2026-12-16T14:00"), durationMin: 45, recurFreq: "NONE", customer: true, moduleCodes: ["MM"],
      location: "Teams", tags: ["UAT", "Defects"], notes: "Walked through GR posting failures in plant 1100.\nInvoice block reason codes need customer confirmation.\n",
      who: ["umar", "shivam", "manas", "selam"], present: ["umar", "shivam", "manas"],
      actions: [["Confirm invoice block reason codes with EEP finance", "umar", "2026-12-21", false], ["Retest GR posting after the config transport", "shivam", "2026-12-19", false], ["Update UAT tracker for MM", "umar", "2026-12-17", true]] },
    { programId: eep.id, ref: ref(), title: "EEP Steering Committee · November", category: "Steering", start: at("2026-11-27T10:00"), durationMin: 90, recurFreq: "NONE", customer: true,
      location: "EEP HQ, Addis Ababa", tags: ["Steering", "Customer"], notes: "M3 recovery plan accepted with 3-week slip.\nCustomer to close master data sign-offs by 15 Dec.\n",
      who: ["rajiv", "vikram", "manas", "abebe", "selam"], present: ["rajiv", "vikram", "manas", "abebe"],
      actions: [["Circulate M3 recovery plan", "manas", "2026-11-30", true], ["Close master data sign-offs", "selam", "2026-12-15", false]] },
    { programId: eep.id, ref: ref(), title: "EEP Daily Stand-up", category: "Scrum", start: at("2026-11-02T09:30"), durationMin: 15, recurFreq: "WEEKDAYS", moduleCodes: ["MM", "FIN"],
      location: "Teams", tags: ["Scrum"], notes: "", who: ["manas", "arvind", "umar", "kuldeep", "shivam", "rohan"], present: [], actions: [] },
  ] as const;
  for (const m of meetings) {
    const { who, present, actions, ...data } = m;
    await db.meeting.create({
      data: {
        ...data, moduleCodes: "moduleCodes" in m ? [...m.moduleCodes] : [], tags: [...m.tags], createdById: u.manas,
        attendees: { create: who.filter((h) => u[h]).map((h) => ({ userId: u[h], present: (present as readonly string[]).includes(h), optional: h === "neha" || (h === "rajiv" && m.category === "Town Hall") })) },
        actions: { create: actions.map(([title, own, due, done]) => ({ title, ownerId: u[own] ?? null, due: new Date(due + "T00:00:00Z"), done })) },
      },
    });
  }
  await db.sequence.upsert({ where: { programId_code: { programId: eep.id, code: "MTG" } }, update: { next: n + 1 }, create: { programId: eep.id, code: "MTG", next: n + 1 } });

  // Team Access Register (user IDs and status only).
  const reg: [string, string, string | null, string, string | null][] = [
    ["shivam", "SAP DEV", "SHIVAMK", "Active", "2027-06-30"], ["shivam", "SAP QAS", "SHIVAMK", "Active", "2027-01-05"], ["shivam", "VPN", "eep\\shivam.k", "Active", null],
    ["umar", "SAP DEV", "UMARS", "Active", null], ["umar", "SAP QAS", "UMARS", "Active", null], ["umar", "SAP PRD", "UMARS_FF", "Requested", null],
    ["rohan", "SAP DEV", "ROHAND", "Active", "2026-12-31"], ["rohan", "VPN", null, "Requested", null], ["kuldeep", "SolMan", "KPANCHAL", "Active", null],
  ];
  const names = Object.fromEntries((await db.user.findMany({ select: { id: true, name: true } })).map((x) => [x.id, x.name]));
  for (const [h, system, loginId, status, exp] of reg)
    if (u[h]) await db.accessRegisterEntry.create({ data: { programId: eep.id, userId: u[h], person: names[u[h]], system, loginId, status, expiresOn: exp ? new Date(exp + "T00:00:00Z") : null } });

  // One shared service account (dummy secret), sealed like src/lib/secrets.ts does in development.
  const k = process.env.VAULT_SERVER_KEY && process.env.VAULT_SERVER_KEY.length >= 32 ? process.env.VAULT_SERVER_KEY : "pulse-vault:" + (process.env.AUTH_SECRET || "");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", createHash("sha256").update(k).digest(), iv);
  const cipher = Buffer.concat([c.update("Demo-Only#RFC2026", "utf8"), c.final()]);
  await db.serviceAccount.create({ data: { programId: eep.id, system: "SAP PRD RFC (EEP)", loginId: "RFC_PULSE", host: "eep-prd.example:3300", cipher: cipher.toString("base64"), iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), revealRoles: ["PROGRAM_MGR", "DELIVERY_MGR"], ownerId: u.manas, rotateBy: new Date("2027-03-31T00:00:00Z"), notes: "Interface user for the Pulse sync. Demo data." } });

  if (u.manas) await db.notification.create({ data: { userId: u.manas, title: "Welcome to Orane Pulse", body: "Alerts for meetings, actions and approvals land here and on your phone once push is on.", url: "/notifications" } });
}
