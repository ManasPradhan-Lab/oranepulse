"use server";
// HR: resource requests (sourcing), pipeline, interviews, JD and Resume Vaults, targets. Ported from pulse-v1 hr.js.
import { redirect } from "next/navigation";
import { z } from "zod";
import type { Prisma, PrismaClient } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { allocationError, canHrEdit, HR_STAGES, parseCsv, utcDate } from "@/lib/people";
import { getOptions } from "@/server/masters/options";
import { syncFromResource } from "@/lib/personSync";

type Tx = Prisma.TransactionClient | PrismaClient;
/** Organisation-wide numbers (JD-001, CAND-0001). */
async function nextOrgRef(tx: Tx, code: "JD" | "CAND", width: number) {
  const s = await tx.orgSequence.upsert({ where: { code }, update: { next: { increment: 1 } }, create: { code, next: 2 } });
  return `${code}-${String(s.next - 1).padStart(width, "0")}`;
}
const back = (tab: string, msg: string, ok = true): never => redirect(`/hr?tab=${tab}&${ok ? "ok" : "e"}=${encodeURIComponent(msg)}`);
async function hrUser() {
  const user = await requireUser();
  if (!canHrEdit(user.orgRole)) throw new Error("HR only");
  return user;
}

export async function updateRequest(form: FormData) {
  const user = await hrUser();
  const id = String(form.get("id"));
  const status = z.enum(["OPEN", "SOURCING", "CANCELLED"]).parse(form.get("status"));
  await db.resourceRequest.update({ where: { id }, data: { status, recruiterId: String(form.get("recruiterId") || "") || null, jdId: String(form.get("jdId") || "") || null } });
  await audit("REQ_UPDATED", { userId: user.id, entity: "ResourceRequest", entityId: id, detail: { status } });
  back("requests", "Request updated.");
}

const CandIn = z.object({
  name: z.string().min(2).max(120), email: z.string().max(200).optional(), phone: z.string().max(40).optional(),
  designation: z.string().max(120).optional(), skills: z.string().max(500).optional(), location: z.string().max(80).optional(),
  experience: z.coerce.number().min(0).max(60).optional(), source: z.string().optional(), requestId: z.string().optional(), notes: z.string().max(1000).optional(),
});
export async function addCandidate(form: FormData) {
  const user = await hrUser();
  const x = CandIn.parse(Object.fromEntries([...form.entries()].filter(([, v]) => v !== "")));
  const sources = await getOptions("hrSource");
  const ref = await db.$transaction(async (tx) => {
    const ref = await nextOrgRef(tx, "CAND", 4);
    await tx.candidate.create({ data: { ref, ...x, source: sources.includes(x.source ?? "") ? x.source : null, requestId: x.requestId || null, recruiterId: user.id } });
    if (x.requestId) await tx.resourceRequest.updateMany({ where: { id: x.requestId, status: "OPEN" }, data: { status: "SOURCING" } });
    return ref;
  });
  back("pipeline", `${ref} added.`);
}

/** Move a candidate to a stage. Joined creates the resource, allocates them and fills the request. */
export async function moveCandidate(form: FormData) {
  const user = await hrUser();
  const id = String(form.get("id"));
  const stage = String(form.get("stage"));
  if (![...HR_STAGES, "REJECTED", "DROPPED"].includes(stage as never)) throw new Error("Bad stage");
  const c = await db.candidate.findUniqueOrThrow({ where: { id }, include: { request: true } });
  if (stage === "JOINED") {
    const q = c.request;
    const rid = "RES-" + c.ref.replace("CAND-", "C");
    if (q) {
      const err = allocationError([], q.programId, q.pct);
      if (err) back("pipeline", err, false);
    }
    // A closed program takes no one (Manas 19 Dec): the new joiner is added without an allocation.
    const qClosed = q ? !!(await db.program.findUnique({ where: { id: q.programId }, select: { closedAt: true } }))?.closedAt : false;
    await db.$transaction(async (tx) => {
      await tx.resource.upsert({
        where: { id: rid }, update: {},
        create: { id: rid, name: c.name, email: c.email, designation: c.designation ?? q?.designation, resourceType: "Regular", location: c.location, joinedOn: utcDate(new Date().toISOString().slice(0, 10)), status: "ACTIVE" },
      });
      if (q) {
        if (!qClosed) await tx.allocation.upsert({ where: { resourceId_programId: { resourceId: rid, programId: q.programId } }, update: {}, create: { resourceId: rid, programId: q.programId, pct: q.pct } });
        await tx.resourceRequest.update({ where: { id: q.id }, data: { status: "FILLED", filledById: rid, filledAt: new Date() } });
      }
      await tx.staffLog.create({ data: { resourceId: rid, byId: user.id, what: `Joined from ${c.ref}${q ? `, fills ${q.ref}` : ""}` } });
      await syncFromResource(tx, rid);
      await tx.candidate.update({ where: { id }, data: { stage } });
    });
    back("pipeline", `${c.name} joined${q ? ` and fills ${q.ref}` : ""}.`);
  }
  await db.candidate.update({ where: { id }, data: { stage } });
  back("pipeline", `${c.ref} moved.`);
}

export async function scheduleInterview(form: FormData) {
  await hrUser();
  const candidateId = String(form.get("candidateId"));
  const date = String(form.get("date") || "");
  const time = String(form.get("time") || "10:00");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) back("interviews", "Pick a date and time.", false);
  const panel = String(form.get("panel") || "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 8);
  // Time is India time (UTC+5:30).
  const at = new Date(new Date(`${date}T${time}:00Z`).getTime() - 330 * 60e3);
  await db.interview.create({ data: { candidateId, round: z.enum(["L1", "L2", "CLIENT", "HR"]).parse(form.get("round")), at, mode: z.enum(["VIDEO", "IN_PERSON", "PHONE"]).parse(form.get("mode")), panel } });
  back("interviews", "Interview scheduled.");
}

/** Panel feedback: HR, or anyone named on the panel. */
export async function interviewFeedback(form: FormData) {
  const user = await requireUser();
  const id = String(form.get("id"));
  const i = await db.interview.findUniqueOrThrow({ where: { id } });
  if (!canHrEdit(user.orgRole) && !i.panel.includes(user.name)) throw new Error("Not on the panel");
  await db.interview.update({
    where: { id },
    data: { status: "DONE", rating: z.coerce.number().int().min(1).max(5).parse(form.get("rating")), recommendation: z.enum(["HIRE", "HOLD", "REJECT"]).parse(form.get("recommendation")), notes: String(form.get("notes") || "").slice(0, 1000) || null },
  });
  back("interviews", "Feedback saved.");
}

export async function saveJd(form: FormData) {
  await hrUser();
  const id = String(form.get("id") || "");
  const data = {
    title: String(form.get("title") || "").trim().slice(0, 120), designation: String(form.get("designation") || "") || null, experience: String(form.get("experience") || "") || null,
    location: String(form.get("location") || "") || null, skills: String(form.get("skills") || "") || null, summary: String(form.get("summary") || "").slice(0, 4000) || null,
  };
  if (!data.title) back("jd", "Title is needed.", false);
  if (id) await db.jobDescription.update({ where: { id }, data: { ...data, version: { increment: 1 } } });
  else await db.$transaction(async (tx) => tx.jobDescription.create({ data: { ...data, ref: await nextOrgRef(tx, "JD", 3) } }));
  back("jd", "JD saved.");
}

export async function saveTargets(form: FormData) {
  const user = await requireUser();
  if (!["HR_HEAD", "ADMIN"].includes(user.orgRole)) throw new Error("Head of HR only");
  const n = (k: string) => z.coerce.number().int().min(0).max(1000).parse(form.get(k));
  const data = { quarter: String(form.get("quarter") || "").slice(0, 60), hires: n("hires"), tatDays: n("tatDays"), utilPct: n("utilPct"), benchPct: n("benchPct") };
  await db.hrTarget.upsert({ where: { id: "CURRENT" }, update: data, create: { id: "CURRENT", ...data } });
  back("targets", "Targets saved.");
}

export async function importCandidates(form: FormData) {
  const user = await hrUser();
  const file = form.get("file");
  if (!(file instanceof File) || file.size > 2_000_000) back("cv", "Choose a CSV file under 2 MB.", false);
  const rows = parseCsv(await (file as File).text());
  const head = rows.shift()?.map((h) => h.trim().toLowerCase()) ?? [];
  const g = (r: string[], k: string) => (r[head.indexOf(k.toLowerCase())] ?? "").trim();
  let n = 0;
  const sources = await getOptions("hrSource");
  for (const r of rows) {
    const name = g(r, "Name");
    if (!name) continue;
    const req = g(r, "Request Ref") ? await db.resourceRequest.findUnique({ where: { ref: g(r, "Request Ref") } }) : null;
    await db.$transaction(async (tx) => tx.candidate.create({
      data: { ref: await nextOrgRef(tx, "CAND", 4), name, email: g(r, "Email") || null, phone: g(r, "Phone") || null, designation: g(r, "Designation") || null, skills: g(r, "Skills") || null,
        location: g(r, "Location") || null, experience: Number(g(r, "Experience (Years)")) || null, source: sources.includes(g(r, "Source")) ? g(r, "Source") : null, requestId: req?.id ?? null, notes: g(r, "Notes") || null, recruiterId: user.id },
    }));
    n++;
  }
  back("cv", `${n} candidates imported.`);
}
