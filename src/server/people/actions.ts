"use server";
// Attendance, leave and WFH, allocation and staffing actions. Rules: src/lib/people.ts. Every change is logged.
import { refresh, revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { isGeneralManagement } from "@/server/people/generalManagement";
import { audit } from "@/lib/audit";
import { nextRef } from "@/lib/refs";
import {
  allocationError, canSetGeneralManagement, CONTRACTOR_TYPE, canChangeAttendance, canEditResource, canSeePay, canDecideLeave, canMarkSelf, canRecommendLeave, canStaff, isAttCode, STAFF_STATUS,
  utcDate, workingDays, addDaysIso, type AttCode,
} from "@/lib/people";
import { asPerson, loadViewer, todayIso } from "./context";
import { getOptions } from "@/server/masters/options";
import { getSetting, setSetting, settingDef, type SettingKey } from "@/lib/settings";
import { syncFromResource } from "@/lib/personSync";
import { needsReplacement } from "@/lib/handover";
import { handoverBeforeLeaving } from "@/server/handover/core";

const iso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const loadPerson = (id: string) => db.resource.findUnique({ where: { id }, include: { allocations: true } });

async function holidaySet(from: string, to: string) {
  const h = await db.holiday.findMany({ where: { date: { gte: utcDate(from), lte: utcDate(to) } } });
  return new Set(h.map((x) => x.date.toISOString().slice(0, 10)));
}

/** Writes register cells and logs each change. */
async function writeCells(resourceId: string, dates: string[], code: AttCode, source: string, byId: string) {
  for (const d of dates) {
    const date = utcDate(d);
    const old = await db.attendance.findUnique({ where: { resourceId_date: { resourceId, date } } });
    if (old?.code === code) continue;
    await db.attendance.upsert({
      where: { resourceId_date: { resourceId, date } },
      update: { code, source, markedById: byId, at: new Date() },
      create: { resourceId, date, code, source, markedById: byId },
    });
    await db.attendanceChange.create({ data: { resourceId, date, fromCode: old?.code ?? null, toCode: code, byId } });
  }
}

// ---------------------------------------------------------------- register cell
export async function setAttendance(resourceId: string, date: string, code: string) {
  const user = await requireUser();
  const v = await loadViewer(user);
  const p = await loadPerson(resourceId);
  if (!p || !iso.safeParse(date).success || !isAttCode(code)) throw new Error("Bad request");
  const today = todayIso();
  const person = asPerson(p);
  const manager = canChangeAttendance(v, person);
  if (!manager && !canMarkSelf(v, person, date, today, code)) throw new Error("You cannot change this person's attendance.");
  if (manager && (date > addDaysIso(today, 120) || date < addDaysIso(today, -400))) throw new Error("Date is out of range.");
  await writeCells(resourceId, [date], code, manager && v.resourceId !== resourceId ? "MANAGER" : "SELF", user.id);
  refresh();
}

/** Clears a marked cell (managers only); logged. */
export async function clearAttendance(resourceId: string, date: string) {
  const user = await requireUser();
  const v = await loadViewer(user);
  const p = await loadPerson(resourceId);
  if (!p || !iso.safeParse(date).success || !canChangeAttendance(v, asPerson(p))) throw new Error("Not allowed");
  const old = await db.attendance.findUnique({ where: { resourceId_date: { resourceId, date: utcDate(date) } } });
  if (!old) return;
  await db.attendance.delete({ where: { resourceId_date: { resourceId, date: utcDate(date) } } });
  await db.attendanceChange.create({ data: { resourceId, date: utcDate(date), fromCode: old.code, toCode: "", byId: user.id } });
  refresh();
}

// ---------------------------------------------------------------- leave and WFH
const LeaveIn = z.object({
  resourceId: z.string().min(1),
  type: z.enum(["LEAVE", "WFH"]),
  leaveType: z.enum(["CASUAL", "SICK", "EARNED", "COMP_OFF", ""]).optional(),
  from: iso, to: iso,
  halfDay: z.string().optional(),
  reason: z.string().max(500).optional(),
  coverId: z.string().optional(),
  direct: z.string().optional(), // "1": a manager sets it directly (approved at once)
});
const back = (msg: string, ok = false): never => redirect(`/attendance?tab=requests&${ok ? "ok" : "e"}=${encodeURIComponent(msg)}`);

/** The person asks; or a People Manager, Program Manager, Module Lead or HR sets it directly for them (approved and logged). */
export async function requestLeave(form: FormData) {
  const user = await requireUser();
  const v = await loadViewer(user);
  const raw = Object.fromEntries(form) as Record<string, string>;
  if (raw.from && !raw.to) raw.to = raw.from; // one day
  const parsed = LeaveIn.safeParse(raw);
  if (!parsed.success) back("Enter the From date (type 2412 for 24 Dec) and pick the type.");
  const x = parsed.data!;
  const p = await loadPerson(x.resourceId);
  if (!p) back("Person not found.");
  const person = asPerson(p!);
  const own = v.resourceId === p!.id;
  const direct = x.direct === "1" && canChangeAttendance(v, person) && !own;
  if (!own && !direct) back("You can only set leave or WFH for people you manage.");
  if (x.to < x.from) back("To is before From.");
  const half = x.halfDay === "on" && x.from === x.to;
  const days = workingDays(x.from, x.to, await holidaySet(x.from, x.to));
  if (!days.length) back("Those dates are only weekends or holidays.");
  const clash = await db.leaveRequest.findFirst({
    where: { resourceId: p!.id, status: { in: ["PENDING", "APPROVED"] }, from: { lte: utcDate(x.to) }, to: { gte: utcDate(x.from) } },
  });
  if (clash) back("There is already a request for some of those days.");
  const r = await db.leaveRequest.create({
    data: {
      resourceId: p!.id, type: x.type, leaveType: x.type === "LEAVE" ? x.leaveType || "CASUAL" : null, from: utcDate(x.from), to: utcDate(x.to),
      halfDay: half, reason: x.reason || null, coverId: x.coverId || null,
      ...(direct ? { status: "APPROVED", decidedById: user.id, decidedAt: new Date(), comment: "Set by " + user.name } : {}),
    },
  });
  if (direct) await writeCells(p!.id, days, x.type === "WFH" ? "WFH" : half ? "HL" : "L", "REQUEST", user.id);
  await audit(direct ? "LEAVE_SET" : "LEAVE_REQUESTED", { userId: user.id, entity: "LeaveRequest", entityId: r.id, detail: { person: p!.name, type: x.type, from: x.from, to: x.to } });
  revalidatePath("/attendance");
  back(direct ? `${x.type === "WFH" ? "WFH" : "Leave"} set for ${p!.name}. The register is updated.` : "Request sent to your Module Lead and Program Manager.", true);
}

export async function decideLeave(form: FormData) {
  const user = await requireUser();
  const v = await loadViewer(user);
  const id = String(form.get("id") ?? "");
  const decision = String(form.get("decision") ?? "");
  const comment = String(form.get("comment") ?? "").slice(0, 500) || null;
  const r = await db.leaveRequest.findUnique({ where: { id }, include: { resource: { include: { allocations: true } } } });
  if (!r) throw new Error("Request not found");
  const person = asPerson(r.resource);
  if (decision === "CANCEL") {
    if (v.resourceId !== r.resourceId && !canChangeAttendance(v, person)) throw new Error("Not allowed");
    if (!["PENDING", "APPROVED"].includes(r.status)) throw new Error("Already closed");
    await db.leaveRequest.update({ where: { id }, data: { status: "CANCELLED", decidedById: user.id, decidedAt: new Date(), comment } });
    if (r.status === "APPROVED") {
      // Take back the cells the approval wrote (only those still from the request).
      const cells = await db.attendance.findMany({ where: { resourceId: r.resourceId, source: "REQUEST", date: { gte: r.from, lte: r.to } } });
      for (const c of cells) {
        await db.attendance.delete({ where: { resourceId_date: { resourceId: c.resourceId, date: c.date } } });
        await db.attendanceChange.create({ data: { resourceId: c.resourceId, date: c.date, fromCode: c.code, toCode: "", byId: user.id } });
      }
    }
  } else if (decision === "RECOMMEND") {
    if (!canRecommendLeave(v, person) || r.status !== "PENDING") throw new Error("Not allowed");
    await db.leaveRequest.update({ where: { id }, data: { recommendedById: user.id, recommendedAt: new Date() } });
  } else {
    if (!canDecideLeave(v, person) || r.status !== "PENDING") throw new Error("Not allowed");
    const approved = decision === "APPROVE";
    const n = await db.leaveRequest.updateMany({ where: { id, status: "PENDING" }, data: { status: approved ? "APPROVED" : "REJECTED", decidedById: user.id, decidedAt: new Date(), comment } });
    if (n.count !== 1) throw new Error("Already decided");
    if (approved) {
      const f = r.from.toISOString().slice(0, 10), t = r.to.toISOString().slice(0, 10);
      await writeCells(r.resourceId, workingDays(f, t, await holidaySet(f, t)), r.type === "WFH" ? "WFH" : r.halfDay ? "HL" : "L", "REQUEST", user.id);
    }
  }
  await audit(`LEAVE_${decision}`, { userId: user.id, entity: "LeaveRequest", entityId: id, detail: { person: r.resource.name } });
  revalidatePath("/attendance");
}

// ---------------------------------------------------------------- allocation and staffing
async function staffUser() {
  const user = await requireUser();
  const roles = [user.orgRole, ...user.memberships.map((m) => m.role)];
  if (!roles.some(canStaff)) throw new Error("Not allowed");
  return user;
}
/** Program Managers act only in their programs; Admin, Portfolio Manager and Head of HR anywhere. */
function mayStaffProgram(user: Awaited<ReturnType<typeof requireUser>>, programId: string) {
  if (["ADMIN", "PORTFOLIO_MGR", "HR_HEAD"].includes(user.orgRole)) return true;
  return user.memberships.some((m) => m.programId === programId && (m.role === "PROGRAM_MGR" || m.role === "PORTFOLIO_MGR"));
}
const slog = (resourceId: string, what: string, byId: string) => db.staffLog.create({ data: { resourceId, what, byId } });

export async function setAllocation(form: FormData) {
  const user = await staffUser();
  const resourceId = String(form.get("resourceId"));
  const programId = String(form.get("programId"));
  const moduleId = String(form.get("moduleId") || "") || null;
  const pct = Number(form.get("pct"));
  const hasRole = form.has("projectRole");
  const projectRole = String(form.get("projectRole") ?? "").trim() || null;
  if (!mayStaffProgram(user, programId)) toTab(resourceId, "allocation", "e=" + encodeURIComponent("You can allocate only in your programs."));
  if (pct > 0 && user.closedProgramIds.includes(programId)) toTab(resourceId, "allocation", "e=" + encodeURIComponent("That program is closed. Nobody can be allocated to it."));
  const cur = await db.allocation.findMany({ where: { resourceId } });
  const err = allocationError(cur, programId, pct, await isGeneralManagement(resourceId));
  if (err) toTab(resourceId, "allocation", "e=" + encodeURIComponent(err));
  const p = await db.program.findUnique({ where: { id: programId } });
  if (moduleId && !(await db.module.findFirst({ where: { id: moduleId, stream: { programId } } }))) toTab(resourceId, "allocation", "e=" + encodeURIComponent("That module is not in this program."));
  const old = cur.find((a) => a.programId === programId);
  if (projectRole && projectRole !== old?.projectRole && !(await getOptions("projectRole")).includes(projectRole)) toTab(resourceId, "allocation", "e=" + encodeURIComponent("Pick a Project Role from the list (Admin › Masters › Project Roles)."));
  const roleData = hasRole ? { projectRole } : {};
  await db.allocation.upsert({ where: { resourceId_programId: { resourceId, programId } }, update: { pct, moduleId, ...roleData }, create: { resourceId, programId, pct, moduleId, ...roleData } });
  await db.resource.update({ where: { id: resourceId }, data: { status: "ACTIVE", benchFrom: null } }).catch(() => null);
  const roleTxt = hasRole && projectRole !== (old?.projectRole ?? null) ? ` as ${projectRole ?? "no Project Role"}` : "";
  await slog(resourceId, `Allocated ${pct}% to ${p?.code}${roleTxt}`, user.id);
  await audit("ALLOCATION_SET", { userId: user.id, entity: "Resource", entityId: resourceId, programId, detail: { programId, pct, moduleId, projectRole }, summary: `allocated ${(await db.resource.findUnique({ where: { id: resourceId } }))?.name ?? resourceId} ${pct}% to ${p?.code}${roleTxt}` });
  toTab(resourceId, "allocation", "ok=" + encodeURIComponent("Allocation saved."));
}

/** Release from a program; with no allocation left the person goes to the bench (HR sees them in Bench). */
export async function releaseFromProgram(form: FormData) {
  const user = await staffUser();
  const resourceId = String(form.get("resourceId"));
  const programId = String(form.get("programId"));
  const reason = String(form.get("reason") ?? "").slice(0, 300);
  const replace = form.get("replace") === "on";
  if (!mayStaffProgram(user, programId)) throw new Error("Not allowed");
  const r = await db.resource.findUniqueOrThrow({ where: { id: resourceId }, include: { allocations: true } });
  const a = r.allocations.find((x) => x.programId === programId);
  if (!a) toTab(resourceId, "allocation", "e=" + encodeURIComponent("Not allocated to that program."));
  const p = await db.program.findUniqueOrThrow({ where: { id: programId } });
  await db.$transaction(async (tx) => {
    await tx.allocation.delete({ where: { resourceId_programId: { resourceId, programId } } });
    if (r.allocations.length === 1) await tx.resource.update({ where: { id: resourceId }, data: { status: "BENCH", benchFrom: new Date(), statusNote: reason || `Released from ${p.code}` } });
    if (replace) {
      const ref = await nextRef(tx, programId, "REQ");
      await tx.resourceRequest.create({ data: { ref, programId, type: "REPLACEMENT", replacesId: resourceId, designation: r.designation || "Consultant", pct: a!.pct, reason: `Replacement for ${r.name}. ${reason}`, raisedById: user.id } });
    }
    await tx.staffLog.create({ data: { resourceId, byId: user.id, what: `Released from ${p.code}${reason ? ": " + reason : ""}${r.allocations.length === 1 ? ". Now on the bench." : ""}${replace ? " Replacement requested." : ""}` } });
  });
  await audit("RESOURCE_RELEASED", { userId: user.id, entity: "Resource", entityId: resourceId, programId, detail: { programId, reason }, summary: `released ${r.name} from ${p.code}${reason ? `: ${reason}` : ""}` });
  toTab(resourceId, "allocation", "ok=" + encodeURIComponent("Released."));
}

const StatusIn = z.object({
  resourceId: z.string(), status: z.enum(Object.keys(STAFF_STATUS) as [string, ...string[]]),
  lastDay: z.string().optional(), leaveFrom: z.string().optional(), leaveTo: z.string().optional(), note: z.string().max(300).optional(),
  request: z.string().optional(), replacementId: z.string().optional(),
});
/** Notice period, resigned, long leave, exited. Notice / resigned / long leave can raise a Replacement or Backfill request. */
export async function setStaffStatus(form: FormData) {
  const user = await staffUser();
  const x = StatusIn.parse(Object.fromEntries(form));
  const r = await db.resource.findUniqueOrThrow({ where: { id: x.resourceId }, include: { allocations: true } });
  if (!["ADMIN", "PORTFOLIO_MGR", "HR_HEAD"].includes(user.orgRole) && !r.allocations.some((a) => mayStaffProgram(user, a.programId)))
    throw new Error("Not allowed");
  const d = (s?: string) => (s && iso.safeParse(s).success ? utcDate(s) : null);
  // Resigned / Exited (Manas 19 Dec): their open work goes to the replacement first; required while they hold any.
  let handNote = "";
  if (needsReplacement(r.status, x.status)) {
    const h = await handoverBeforeLeaving(user, { resourceId: r.id, userId: r.userId, name: r.name }, x.replacementId, `marked ${STAFF_STATUS[x.status as keyof typeof STAFF_STATUS].label}`);
    if (h.error) toTab(r.id, "staffing", "e=" + encodeURIComponent(h.error));
    handNote = h.note;
  }
  await db.resource.update({
    where: { id: r.id },
    data: { status: x.status, lastDay: d(x.lastDay), leaveFrom: d(x.leaveFrom), leaveTo: d(x.leaveTo), statusNote: x.note || null, benchFrom: x.status === "BENCH" ? new Date() : null },
  });
  await syncFromResource(db, r.id);
  let reqRef = "";
  if (x.request === "on" && r.allocations[0] && ["NOTICE", "RESIGNED", "LONG_LEAVE"].includes(x.status)) {
    const a = r.allocations[0];
    reqRef = await db.$transaction(async (tx) => {
      const ref = await nextRef(tx, a.programId, "REQ");
      await tx.resourceRequest.create({
        data: {
          ref, programId: a.programId, type: x.status === "LONG_LEAVE" ? "BACKFILL" : "REPLACEMENT", replacesId: r.id, designation: r.designation || "Consultant",
          pct: a.pct, needBy: x.status === "LONG_LEAVE" ? d(x.leaveFrom) : d(x.lastDay), reason: `${STAFF_STATUS[x.status as keyof typeof STAFF_STATUS].label}: ${r.name}. ${x.note ?? ""}`, raisedById: user.id,
        },
      });
      return ref;
    });
  }
  await slog(r.id, `Status: ${STAFF_STATUS[x.status as keyof typeof STAFF_STATUS].label}${x.note ? " (" + x.note + ")" : ""}${reqRef ? `. Request ${reqRef} raised.` : ""}`, user.id);
  await audit("RESOURCE_STATUS", { userId: user.id, entity: "Resource", entityId: r.id, detail: { status: x.status } });
  toTab(r.id, "staffing", "ok=" + encodeURIComponent("Status saved." + handNote + (reqRef ? ` ${reqRef} raised for HR.` : "")));
}

/** People Manager (reporting manager). Admin, HR and staffing roles set it. */
const toTab = (id: string, tab: string, q: string) => redirect(`/resources/${encodeURIComponent(id)}?tab=${tab}&${q}`);
const DetailsIn = z.object({
  name: z.string().trim().min(1, "Name is required.").max(120),
  employeeId: z.string().trim().max(40),
  email: z.union([z.literal(""), z.string().trim().toLowerCase().email("Enter a valid email address.")]),
  phone: z.string().trim().max(30).regex(/^[0-9+()\-. ]*$/, "Phone may hold only digits, spaces and + ( ) - ."),
  resourceType: z.string().trim().max(60),
  contractorCompany: z.string().trim().max(120).optional(),
  attendanceApplicable: z.enum(["yes", "no"]).optional(),
  designation: z.string().trim().max(120),
  location: z.string().trim().max(120),
  joinedOn: z.union([z.literal(""), iso]),
  weeklyHours: z.union([z.literal(""), z.coerce.number().min(0, "Weekly hours must be 0 to 80.").max(80, "Weekly hours must be 0 to 80.")]),
  compType: z.enum(["", "MONTHLY", "HOURLY"]).optional(),
  compAmount: z.union([z.literal(""), z.coerce.number().min(0, "Salary cannot be negative.").max(1e10)]).optional(),
});
const fmt = (x: unknown) => (x == null || x === "" ? "blank" : x instanceof Date ? x.toISOString().slice(0, 10) : String(x));

/** Saves a person's master data from the Profile tab. Pay fields are read only from roles that can see money. Logged field by field. */
export async function saveResourceDetails(form: FormData) {
  const user = await requireUser();
  const v = await loadViewer(user);
  const resourceId = String(form.get("resourceId"));
  const r = await loadPerson(resourceId);
  if (!r) throw new Error("Person not found");
  if (!canEditResource(v, asPerson(r))) throw new Error("You cannot edit this person's details.");
  const raw = Object.fromEntries(form) as Record<string, string>;
  const parsed = DetailsIn.safeParse(raw);
  if (!parsed.success) toTab(resourceId, "profile", "edit=1&e=" + encodeURIComponent(parsed.error.issues[0]?.message ?? "Check the fields."));
  const x = parsed.data!;
  const pay = canSeePay(user.orgRole);
  const data = {
    name: x.name, employeeId: x.employeeId || null, email: x.email || null, phone: x.phone || null, resourceType: x.resourceType || null,
    contractorCompany: x.resourceType === CONTRACTOR_TYPE ? x.contractorCompany || null : null,
    ...(x.attendanceApplicable ? { attendanceApplicable: x.attendanceApplicable === "yes" } : {}),
    designation: x.designation || null, location: x.location || null, joinedOn: x.joinedOn ? utcDate(x.joinedOn) : null,
    weeklyHours: x.weeklyHours === "" ? null : x.weeklyHours,
    ...(pay ? { compType: x.compType || null, compAmount: x.compAmount === "" || x.compAmount == null ? null : x.compAmount } : {}),
  };
  if (data.resourceType === CONTRACTOR_TYPE && !data.contractorCompany)
    toTab(resourceId, "profile", "edit=1&e=" + encodeURIComponent("Pick the Contractor Company (add it in Admin › Masters if it is missing)."));
  if (data.employeeId && (await db.resource.findFirst({ where: { employeeId: data.employeeId, NOT: { id: resourceId } } })))
    toTab(resourceId, "profile", "edit=1&e=" + encodeURIComponent(`Employee ID ${data.employeeId} is already used by someone else.`));
  if (data.email && (await db.resource.findFirst({ where: { email: data.email, NOT: { id: resourceId } } })))
    toTab(resourceId, "profile", "edit=1&e=" + encodeURIComponent(`${data.email} is already on another person.`));
  const LABEL: Record<string, string> = {
    name: "Name", employeeId: "Employee ID", email: "Email", phone: "Phone", resourceType: "Type", contractorCompany: "Contractor Company", attendanceApplicable: "Attendance Applicable", designation: "Designation", location: "Location",
    joinedOn: "Joined On", weeklyHours: "Weekly Hours", compType: "Pay Basis", compAmount: "Salary",
  };
  const changed: Record<string, { from: string; to: string }> = {};
  for (const [k, nv] of Object.entries(data)) {
    const ov = (r as Record<string, unknown>)[k];
    const a = ov == null ? null : k === "compAmount" ? Number(ov) : ov instanceof Date ? ov.toISOString().slice(0, 10) : ov;
    const b = nv == null ? null : nv instanceof Date ? nv.toISOString().slice(0, 10) : nv;
    if (a !== b) changed[LABEL[k]] = k === "compAmount" ? { from: "hidden", to: "hidden" } : { from: fmt(a), to: fmt(b) };
  }
  if (!Object.keys(changed).length) toTab(resourceId, "profile", "ok=" + encodeURIComponent("Nothing changed."));
  await db.resource.update({ where: { id: resourceId }, data });
  const synced = await syncFromResource(db, resourceId);
  if (synced.userCreated) await audit("USER_CREATED", { userId: user.id, entity: "User", entityId: synced.userCreated, detail: { fromResource: resourceId, via: "Resource profile" } });
  await slog(resourceId, `Details changed: ${Object.keys(changed).join(", ")}`, user.id);
  await audit("RESOURCE_UPDATED", {
    userId: user.id, entity: "Resource", entityId: resourceId, detail: changed,
    summary: `updated ${data.name}'s details (${Object.keys(changed).join(", ")})`,
  });
  revalidatePath("/resources");
  toTab(resourceId, "profile", "ok=" + encodeURIComponent("Details saved."));
}

export async function setManager(form: FormData) {
  const user = await requireUser();
  if (!["ADMIN", "HR_HEAD", "HR_EXEC", "PORTFOLIO_MGR", "PROGRAM_MGR"].includes(user.orgRole)) throw new Error("Not allowed");
  const resourceId = String(form.get("resourceId"));
  const managerId = String(form.get("managerId") || "") || null;
  await db.resource.update({ where: { id: resourceId }, data: { managerId } });
  const m = managerId ? await db.user.findUnique({ where: { id: managerId } }) : null;
  await slog(resourceId, `People Manager: ${m?.name ?? "none"}`, user.id);
  toTab(resourceId, "staffing", "ok=" + encodeURIComponent("People Manager saved."));
}

/** Resource request raised by a Program Manager (New / Replacement / Backfill). */
export async function raiseResourceRequest(form: FormData) {
  const user = await staffUser();
  const programId = String(form.get("programId"));
  if (!mayStaffProgram(user, programId)) throw new Error("Not allowed");
  if (user.closedProgramIds.includes(programId)) redirect("/hr?tab=requests&e=" + encodeURIComponent("That program is closed."));
  const type = z.enum(["NEW", "REPLACEMENT", "BACKFILL"]).parse(form.get("type"));
  const designation = String(form.get("designation") || "").trim().slice(0, 120);
  if (!designation) redirect("/hr?tab=requests&e=" + encodeURIComponent("Role / Designation is needed."));
  const needBy = String(form.get("needBy") || "");
  const ref = await db.$transaction(async (tx) => {
    const ref = await nextRef(tx, programId, "REQ");
    await tx.resourceRequest.create({
      data: { ref, programId, type, designation, pct: Math.min(100, Math.max(10, Number(form.get("pct") || 100))), needBy: iso.safeParse(needBy).success ? utcDate(needBy) : null,
        reason: String(form.get("reason") || "").slice(0, 500) || null, raisedById: user.id },
    });
    return ref;
  });
  await audit("REQ_RAISED", { userId: user.id, entity: "ResourceRequest", entityId: ref, programId, ref, summary: `raised ${ref}: ${type.toLowerCase()} ${designation}` });
  redirect("/hr?tab=requests&ok=" + encodeURIComponent(`${ref} raised. HR will pick it up.`));
}

/** Fill a request from the bench: allocates the person and closes the request. */
export async function fillFromBench(form: FormData) {
  const user = await requireUser();
  const id = String(form.get("requestId"));
  const resourceId = String(form.get("resourceId"));
  const q = await db.resourceRequest.findUniqueOrThrow({ where: { id } });
  if (!mayStaffProgram(user, q.programId) && !["HR_HEAD", "HR_EXEC"].includes(user.orgRole)) throw new Error("Not allowed");
  if (!["OPEN", "SOURCING"].includes(q.status)) throw new Error("Request is closed");
  if (user.closedProgramIds.includes(q.programId)) redirect("/hr?tab=bench&e=" + encodeURIComponent("That program is closed. Nobody can be allocated to it."));
  const cur = await db.allocation.findMany({ where: { resourceId } });
  const err = allocationError(cur, q.programId, q.pct, await isGeneralManagement(resourceId));
  if (err) redirect("/hr?tab=bench&e=" + encodeURIComponent(err));
  await db.$transaction([
    db.allocation.upsert({ where: { resourceId_programId: { resourceId, programId: q.programId } }, update: { pct: q.pct }, create: { resourceId, programId: q.programId, pct: q.pct } }),
    db.resource.update({ where: { id: resourceId }, data: { status: "ACTIVE", benchFrom: null } }),
    db.resourceRequest.update({ where: { id }, data: { status: "FILLED", filledById: resourceId, filledAt: new Date() } }),
    db.staffLog.create({ data: { resourceId, byId: user.id, what: `Filled ${q.ref} from the bench (${q.pct}%)` } }),
  ]);
  redirect("/hr?tab=requests&ok=" + encodeURIComponent(`${q.ref} filled from the bench.`));
}

// ---------------------------------------------------------------- per-program People settings
/** Program Manager of the program, Portfolio Manager or Admin. */
export async function savePeopleSettings(form: FormData) {
  const user = await requireUser();
  const programId = String(form.get("programId"));
  const ok = ["ADMIN", "PORTFOLIO_MGR"].includes(user.orgRole) || user.memberships.some((m) => m.programId === programId && m.role === "PROGRAM_MGR");
  if (!ok) throw new Error("Only the Program Manager or Admin changes these settings.");
  const values: [string, unknown][] = [
    ["people.projectLevel", form.get("projectLevel") === "PROGRAM" ? "PROGRAM" : "STREAM"],
    ["people.unmarkedAbsent", form.get("unmarkedAbsent") !== "OFFICE"],
    ["people.dmCanEdit", form.get("dmCanEdit") === "YES"],
  ];
  const changed: string[] = [];
  for (const [k, raw] of values) {
    const def = settingDef(k)!;
    const old = await getSetting(programId, k as SettingKey);
    const v = await setSetting(programId, k, raw, user.id);
    if (v !== old) changed.push(`${def.label}: ${String(old)} → ${String(v)}`);
  }
  if (changed.length)
    await audit("SETTINGS_UPDATED", { userId: user.id, entity: "Program", entityId: programId, summary: `changed program settings: ${changed.join("; ")}`.slice(0, 1000) });
  revalidatePath("/attendance");
  redirect("/attendance?tab=settings&ok=" + encodeURIComponent("Settings saved."));
}

/**
 * General Management on or off (Manas, 19 Dec). On: salary becomes company overhead for all programs, no timesheet, never on
 * the bench, and every program allocation is removed (the user ticks a confirm when there are any). Off: back to normal
 * staffing, not allocated until someone allocates them. Admin, Portfolio Manager and Head of HR only.
 */
export async function setGeneralManagement(form: FormData) {
  const user = await requireUser();
  const resourceId = String(form.get("resourceId"));
  const on = form.get("on") === "1";
  if (!canSetGeneralManagement(user.orgRole)) toTab(resourceId, "allocation", "e=" + encodeURIComponent("Only Admin, Portfolio Manager or Head of HR set General Management."));
  const r = await db.resource.findUniqueOrThrow({ where: { id: resourceId }, include: { allocations: { include: { program: true } } } });
  if (r.generalManagement === on) toTab(resourceId, "allocation", "ok=" + encodeURIComponent("No change."));
  if (on && r.allocations.length && form.get("confirm") !== "on")
    toTab(resourceId, "allocation", "e=" + encodeURIComponent(`Tick the box to remove ${r.name}'s ${r.allocations.length} program allocation${r.allocations.length > 1 ? "s" : ""} first.`));
  await db.$transaction(async (tx) => {
    if (on) await tx.allocation.deleteMany({ where: { resourceId } });
    await tx.resource.update({ where: { id: resourceId }, data: on ? { generalManagement: true, status: r.status === "BENCH" ? "ACTIVE" : r.status, benchFrom: null } : { generalManagement: false } });
    await tx.staffLog.create({ data: { resourceId, byId: user.id, what: on ? `Marked General Management (company overhead, all programs, no timesheet)${r.allocations.length ? `; removed ${r.allocations.map((a) => `${a.program.code} ${a.pct}%`).join(", ")}` : ""}` : "General Management switched off" } });
  });
  if (on) for (const a of r.allocations) await audit("ALLOCATION_REMOVED", { userId: user.id, entity: "Resource", entityId: r.id, programId: a.programId, summary: `removed ${r.name}'s ${a.pct}% allocation to ${a.program.code} (moved to General Management)`, detail: { pct: a.pct, projectRole: a.projectRole } });
  await audit(on ? "GENERAL_MANAGEMENT_ON" : "GENERAL_MANAGEMENT_OFF", { userId: user.id, entity: "Resource", entityId: r.id, summary: on ? `marked ${r.name} as General Management (salary to company overhead, no timesheet)` : `switched off General Management for ${r.name}`, detail: { removed: r.allocations.map((a) => ({ program: a.program.code, pct: a.pct })) } });
  revalidatePath("/resources");
  toTab(resourceId, "allocation", "ok=" + encodeURIComponent(on ? `${r.name} is now General Management: salary goes to company overhead, no timesheet.` : `${r.name} is back to normal staffing. Allocate them to a program when ready.`));
}
