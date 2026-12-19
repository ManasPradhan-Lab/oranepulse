"use server";
// Resources import (CSV from the template). Admin and HR only. Over-allocation is refused per row.
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { changeGmLevel, gmLevelOfId } from "@/server/people/generalManagement";
import { audit } from "@/lib/audit";
import { allocationError, parseCsv, parseGm, utcDate } from "@/lib/people";
import { parseDateInput, isoDate } from "@/lib/dates";
import { RESOURCE_COLUMNS } from "./import-columns";
import { isPlaceholder, syncFromResource } from "@/lib/personSync";
import { ensureOpenSeats } from "./openSeats";

export async function importResources(form: FormData) {
  const user = await requireUser();
  if (!["ADMIN", "HR_HEAD", "HR_EXEC"].includes(user.orgRole)) throw new Error("Not allowed");
  const file = form.get("file");
  if (!(file instanceof File) || file.size > 2_000_000) redirect("/resources?e=" + encodeURIComponent("Choose a CSV file under 2 MB."));
  const rows = parseCsv(await (file as File).text());
  const head = rows.shift()?.map((h) => h.trim().toLowerCase()) ?? [];
  const col = (name: string) => head.indexOf(name.toLowerCase());
  if (col("Name") < 0) redirect("/resources?e=" + encodeURIComponent("The first row must be the template's headings: " + RESOURCE_COLUMNS.join(", ")));
  const get = (r: string[], name: string) => (col(name) >= 0 ? (r[col(name)] ?? "").trim() : "");
  let added = 0, updated = 0, requests = 0;
  const errors: string[] = [];
  for (const [i, r] of rows.entries()) {
    const name = get(r, "Name");
    if (!name) continue;
    // "Open Position" rows are vacancies, not people: an open Resource Request on the program instead (Manas, 19 Dec).
    if (isPlaceholder(name)) {
      const prog = Number(get(r, "Project No")) ? await db.program.findUnique({ where: { number: Number(get(r, "Project No")) } }) : null;
      if (!prog) { errors.push(`Row ${i + 2}: "${name}" is an open position, not a person; give its Project No to raise it as a Resource Request.`); continue; }
      requests += (await ensureOpenSeats(db, prog.id, [{ designation: get(r, "Designation"), pct: Number(get(r, "Allocation %") || 100), module: get(r, "Module Code") || null }], user.id)).length;
      continue;
    }
    const email = get(r, "Email").toLowerCase() || null;
    let id = get(r, "Resource ID");
    const existing = id ? await db.resource.findUnique({ where: { id } }) : email ? await db.resource.findFirst({ where: { email } }) : null;
    if (existing) id = existing.id;
    else if (!id) id = "RES-" + Date.now().toString(36).toUpperCase() + i;
    const mgrEmail = get(r, "People Manager Email").toLowerCase();
    const mgr = mgrEmail ? await db.user.findUnique({ where: { email: mgrEmail } }) : null;
    const joined = parseDateInput(get(r, "Joined On"));
    const linked = email ? await db.user.findUnique({ where: { email } }) : null;
    const data = {
      name, email, resourceType: get(r, "Type") || null, designation: get(r, "Designation") || null, location: get(r, "Location") || null,
      managerId: mgr?.id ?? existing?.managerId ?? null, joinedOn: joined ? utcDate(isoDate(joined)) : existing?.joinedOn ?? null,
      phone: get(r, "Phone") || existing?.phone || null,
      employeeId: get(r, "Employee ID") || existing?.employeeId || null,
      weeklyHours: get(r, "Weekly Hours") && Number.isFinite(Number(get(r, "Weekly Hours"))) ? Number(get(r, "Weekly Hours")) : existing?.weeklyHours ?? null,
    };
    try {
      await db.resource.upsert({
        where: { id }, update: data,
        create: { id, ...data, userId: linked && !(await db.resource.findUnique({ where: { userId: linked.id } })) ? linked.id : null },
      });
      await syncFromResource(db, id);
      if (existing) updated++; else added++;
      const want = parseGm(get(r, "General Management"));
      const gmErr = want ? await changeGmLevel(id, want, user, { source: "Resources import" }) : null;
      if (gmErr) errors.push(`Row ${i + 2} (${name}): ${gmErr}`);
      const gm = await gmLevelOfId(id);
      const pno = Number(get(r, "Project No"));
      if (pno && gm === "ORG") { errors.push(`Row ${i + 2} (${name}): Organization-Level Overhead, so no allocation to program ${pno}.`); continue; }
      if (pno) {
        const prog = await db.program.findUnique({ where: { number: pno } });
        const pct = Number(get(r, "Allocation %") || 100);
        if (!prog) { errors.push(`Row ${i + 2}: no program ${pno}.`); continue; }
        const err = allocationError(await db.allocation.findMany({ where: { resourceId: id } }), prog.id, pct, gm === "ORG");
        if (err) { errors.push(`Row ${i + 2} (${name}): ${err}`); continue; }
        const mod = gm !== "PROJECT" && get(r, "Module Code") ? await db.module.findFirst({ where: { code: get(r, "Module Code"), stream: { programId: prog.id } } }) : null;
        const projectRole = get(r, "Project Role") || undefined;
        await db.allocation.upsert({ where: { resourceId_programId: { resourceId: id, programId: prog.id } }, update: { pct, moduleId: mod?.id ?? null, ...(projectRole ? { projectRole } : {}) }, create: { resourceId: id, programId: prog.id, pct, moduleId: mod?.id ?? null, projectRole: projectRole ?? null } });
      }
    } catch (e) {
      errors.push(`Row ${i + 2} (${name}): ${e instanceof Error ? e.message.split("\n").pop() : "failed"}`);
    }
  }
  await audit("RESOURCES_IMPORTED", { userId: user.id, detail: { added, updated, requests, errors: errors.length } });
  const msg = `Imported: ${added} added, ${updated} updated.` + (requests ? ` ${requests} open positions raised as Resource Requests (HR).` : "") + (errors.length ? ` ${errors.length} rows skipped: ${errors.slice(0, 5).join(" ")}` : "");
  redirect(`/resources?${errors.length ? "e" : "ok"}=${encodeURIComponent(msg)}`);
}
