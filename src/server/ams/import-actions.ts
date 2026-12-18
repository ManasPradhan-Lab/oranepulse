"use server";
// CSV imports for tickets, contracts, SLA policy, escalation matrix, CRs and the rate card. Each kind has a
// downloadable template (/api/ams/template/<kind>, same headers). Rows are checked one by one; good rows are kept,
// the first errors are reported back on the page.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { Role, TicketType } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { nextRef } from "@/lib/refs";
import { parseDateInput } from "@/lib/dates";
import { ALL_ROLES, roleIn } from "@/lib/permissions";
import { csvObjects } from "./csv";
import { canConfigureAms, canEditContracts, STATUS_LABEL, ticketAccess, TYPE_LABEL } from "./tickets";
import { canRaiseCr, BILLING_LABEL, PRICING_LABEL, SOURCE_LABEL } from "./change-board";
import { DEFAULT_ESCALATION, DEFAULT_SLA } from "./sla";
import { createTicket } from "./create";

const RETURN: Record<string, string> = {
  tickets: "/tickets", contracts: "/tickets/setup", sla: "/tickets/setup", escalation: "/tickets/setup", crs: "/change-board", rates: "/change-board/rates",
};
const byLabel = (map: Record<string, string>, v: string) => {
  const k = v.trim().toLowerCase();
  return Object.entries(map).find(([key, l]) => key.toLowerCase() === k || l.toLowerCase() === k)?.[0];
};
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

export async function importAms(form: FormData) {
  const user = await requireUser();
  const kind = String(form.get("kind"));
  const ret = RETURN[kind];
  if (!ret) throw new Error("Unknown import");
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) redirect(`${ret}?e=${encodeURIComponent("Choose a CSV file first.")}`);
  if ((file as File).size > 5_000_000) redirect(`${ret}?e=${encodeURIComponent("File is over 5 MB.")}`);
  const rows = csvObjects(await (file as File).text());
  const programs = await db.program.findMany({ select: { id: true, code: true, currency: true } });
  const progByCode = new Map(programs.map((p) => [p.code.toUpperCase(), p]));
  const errors: string[] = [];
  let ok = 0;

  for (const [i, r] of rows.entries()) {
    const line = i + 2;
    try {
      if (kind === "tickets") {
        const p = progByCode.get((r["Program Code"] || "").toUpperCase());
        if (!p) throw new Error("unknown Program Code");
        const role = roleIn(user, p.id);
        const a = ticketAccess(role, user.id);
        if (!a.raise || a.customer) throw new Error(`you cannot import tickets into ${p.code}`);
        const type = byLabel(TYPE_LABEL, r["Type"] || "") as TicketType | undefined;
        if (!type) throw new Error("Type must be Incident, Service Request or UAT Issue");
        const priority = (r["Priority"] || "P3").toUpperCase();
        if (!["P1", "P2", "P3", "P4"].includes(priority)) throw new Error("Priority must be P1 to P4");
        const mod = r["Module Code"] ? await db.module.findFirst({ where: { code: r["Module Code"], stream: { programId: p.id } } }) : null;
        if (r["Module Code"] && !mod) throw new Error(`module ${r["Module Code"]} not in ${p.code}`);
        const assignee = r["Assignee Email"] ? await db.user.findUnique({ where: { email: r["Assignee Email"].toLowerCase() } }) : null;
        if (r["Assignee Email"] && !assignee) throw new Error(`no user ${r["Assignee Email"]}`);
        const status = r["Status"] ? byLabel(STATUS_LABEL, r["Status"]) : "NEW";
        if (!status) throw new Error(`unknown Status ${r["Status"]}`);
        const raised = r["Raised On"] ? parseDateInput(r["Raised On"]) : null;
        if (r["Raised On"] && !raised) throw new Error("Raised On is not a date (DD/MM/YYYY)");
        const email = (r["Requester Email"] || user.email).toLowerCase();
        if (!z.string().email().safeParse(email).success) throw new Error("Requester Email is not an email");
        await createTicket({
          programId: p.id, type, priority, moduleId: mod?.id ?? null, subject: r["Subject"] || "(no subject)", description: r["Description"],
          gapCode: r["Gap Code"], channel: byLabel({ PORTAL: "Portal", IN_APP: "In-App", EMAIL: "Email", PHONE: "Phone" }, r["Channel"] || "") ?? "IN_APP",
          requesterName: r["Requester Name"] || email, requesterEmail: email, raisedById: user.id, authorName: r["Requester Name"] || user.name,
          assigneeId: assignee ? assignee.id : undefined, status, createdAt: raised ?? undefined,
        });
      } else if (kind === "contracts") {
        const p = progByCode.get((r["Program Code"] || "").toUpperCase());
        if (!p) throw new Error("unknown Program Code");
        if (!canEditContracts(roleIn(user, p.id))) throw new Error(`you cannot edit contracts of ${p.code}`);
        const name = r["Contract Name"]?.trim();
        if (!name) throw new Error("Contract Name is required");
        const wd = (r["Work Days"] || "Mon,Tue,Wed,Thu,Fri").split(/[,\s]+/).map((d) => DAYS.indexOf(d.slice(0, 3).toLowerCase())).filter((n) => n >= 0);
        const data = {
          slaTier: r["SLA Tier"] || "Gold", model: /pack/i.test(r["Model"] || "") ? "TICKET_PACK" : "RESERVED_HOURS",
          reservedPerMonth: Number(r["Reserved Per Month"]) || 0, carryForward: Number(r["Carry Forward"]) || 0,
          overageRate: r["Overage Rate"] ? Number(r["Overage Rate"]) : null, utcOffsetMin: Number(r["UTC Offset Minutes"] || 180),
          dayStart: r["Day Start"] || "09:00", dayEnd: r["Day End"] || "18:00", workDays: wd.length ? wd : [1, 2, 3, 4, 5], mailbox: r["Mailbox"]?.toLowerCase() || null,
        };
        const ex = await db.amsContract.findFirst({ where: { programId: p.id, name } });
        if (ex) await db.amsContract.update({ where: { id: ex.id }, data });
        else await db.amsContract.create({
          data: { programId: p.id, name, ...data, slaPolicies: { create: DEFAULT_SLA.map((s) => ({ ...s })) }, escalation: { create: DEFAULT_ESCALATION.map((e) => ({ ...e, contactRole: e.contactRole as Role | null })) } },
        });
      } else if (kind === "sla" || kind === "escalation") {
        const c = await db.amsContract.findFirst({ where: { name: r["Contract Name"] } });
        if (!c) throw new Error(`no contract named ${r["Contract Name"]}`);
        if (!canConfigureAms(roleIn(user, c.programId))) throw new Error("you cannot configure this contract");
        if (kind === "sla") {
          const pr = (r["Priority"] || "").toUpperCase();
          const rm = Number(r["First Response Minutes"]), sm = Number(r["Resolution Minutes"]);
          if (!["P1", "P2", "P3", "P4"].includes(pr) || !(rm > 0 && sm >= rm)) throw new Error("check Priority and minutes");
          const clock24x7 = /24/.test(r["Clock"] || "");
          await db.slaPolicy.upsert({ where: { contractId_priority: { contractId: c.id, priority: pr } }, update: { responseMin: rm, resolutionMin: sm, clock24x7 }, create: { contractId: c.id, priority: pr, responseMin: rm, resolutionMin: sm, clock24x7 } });
        } else {
          const lv = (r["Level"] || "").toUpperCase();
          if (!/^L[1-5]$/.test(lv)) throw new Error("Level must be L1 to L5");
          const pct = Number(r["Trigger % of Resolution SLA"]);
          if (!(pct >= 0 && pct <= 500)) throw new Error("Trigger % must be 0 to 500");
          const rr = (r["Contact Role"] || "").toUpperCase();
          const contactRole = (ALL_ROLES as string[]).includes(rr) ? (rr as Role) : null;
          const data = { contact: r["Contact"] || lv, contactRole, triggerPct: pct, channels: r["Channels"] || "Email" };
          await db.escalationLevel.upsert({ where: { contractId_level: { contractId: c.id, level: lv } }, update: data, create: { contractId: c.id, level: lv, ...data } });
        }
      } else if (kind === "crs") {
        const p = progByCode.get((r["Program Code"] || "").toUpperCase());
        if (!p) throw new Error("unknown Program Code");
        const role = roleIn(user, p.id);
        if (!role || !canRaiseCr(role) || role.startsWith("CUST_")) throw new Error(`you cannot import CRs into ${p.code}`);
        const mod = r["Module Code"] ? await db.module.findFirst({ where: { code: r["Module Code"], stream: { programId: p.id } } }) : null;
        if (r["Module Code"] && !mod) throw new Error(`module ${r["Module Code"]} not in ${p.code}`);
        const rate = r["Role"] ? await db.rateCard.findUnique({ where: { role_currency: { role: r["Role"], currency: p.currency } } }) : null;
        if (r["Role"] && !rate) throw new Error(`role ${r["Role"]} has no ${p.currency} rate`);
        const hours = Number(r["Hours"]) || 0;
        const pricing = byLabel(PRICING_LABEL, r["Pricing"] || "TM") ?? "TM";
        await db.$transaction(async (tx) => {
          const ref = await nextRef(tx, p.id, "CR");
          await tx.changeRequest.create({
            data: {
              ref, programId: p.id, moduleId: mod?.id ?? null, title: r["Title"] || "(untitled)", reason: r["Reason"] || null,
              source: byLabel(SOURCE_LABEL, r["Source"] || "") ?? "CUSTOMER_REQUEST", sourceRef: r["Source Reference"] || null,
              requestedById: user.id, requestedByName: r["Requested By"] || user.name, stage: "IMPACT_ASSESSMENT",
              billing: byLabel(BILLING_LABEL, r["Billing"] || "") ?? "BILLABLE", pricing, fixedPrice: pricing === "FIXED" ? Number(r["Fixed Price"]) || 0 : null,
              scheduleImpactDays: Math.max(0, Math.round(Number(r["Schedule Impact Days"]) || 0)),
              efforts: rate && hours ? { create: { role: rate.role, hours, costRate: rate.costRate, billRate: rate.billRate } } : undefined,
              log: { create: { who: user.name, text: "Imported from CSV" } },
            },
          });
        });
      } else if (kind === "rates") {
        if (user.orgRole !== "ADMIN") throw new Error("only Admin edits the rate card");
        const role = r["Role"]?.trim(), currency = (r["Currency"] || "USD").toUpperCase().slice(0, 3);
        const costRate = Number(r["Cost Rate"]), billRate = Number(r["Bill Rate"]);
        if (!role || !(costRate >= 0) || !(billRate >= 0)) throw new Error("Role, Cost Rate and Bill Rate are required");
        await db.rateCard.upsert({ where: { role_currency: { role, currency } }, update: { costRate, billRate }, create: { role, currency, costRate, billRate } });
      }
      ok++;
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (m === "NEXT_REDIRECT") throw e;
      errors.push(`Row ${line}: ${m}`);
    }
  }
  await audit("AMS_IMPORT", { userId: user.id, entity: kind, detail: { ok, errors: errors.length } });
  revalidatePath(ret);
  const msg = `Imported ${ok} of ${rows.length} rows.` + (errors.length ? ` ${errors.slice(0, 3).join(" · ")}${errors.length > 3 ? ` (+${errors.length - 3} more)` : ""}` : "");
  redirect(`${ret}${ret.includes("?") ? "&" : "?"}${errors.length ? "e" : "msg"}=${encodeURIComponent(msg)}`);
}
