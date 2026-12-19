"use server";
// Program setup grids (Setup › Streams, Modules, Milestones): save the whole grid in one go, and read a sheet from an
// Excel file into the grid for review before saving. Rows match by Pulse ID, else by name / code, so saving twice or
// re-importing never makes duplicates. A row marked for removal is deleted only when nothing hangs off it.
import { revalidatePath } from "next/cache";
import type { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { canManageProgram, roleIn } from "@/lib/permissions";
import { formatDate, parseDateInput } from "@/lib/dates";
import { milestoneRef } from "@/lib/refs";
import { streamKey } from "@/lib/setup";
import { rowsFromMatrix, SETUP_COLUMNS, SETUP_SHEET, type SetupKind, type SetupRow } from "@/lib/setupColumns";
import { loadWorkbook, sheetRows } from "@/server/import/xlsx";

export type GridRow = SetupRow & { _del?: string };
/** ids: the saved record's Pulse ID per row sent (same order), so the grid can keep typing on the same records. */
export type GridResult = { ok: boolean; message: string; errors: string[]; rows?: GridRow[]; ids?: (string | null)[] };

async function manager(code: string) {
  const user = await requireUser();
  const program = await db.program.findUnique({ where: { code } });
  if (!program) throw new Error("Program not found");
  const role = roleIn(user, program.id);
  if (!role || !canManageProgram(role)) throw new Error("Only the Program Manager, Portfolio Manager or Admin can set up a program.");
  return { user, program };
}

const num = (s: string | undefined) => {
  if (!s?.trim()) return null;
  const n = Number(s.replace(/[,%\s]/g, ""));
  return Number.isFinite(n) ? n : NaN;
};
const pctOf = (s: string | undefined) => { const n = num(s); return n == null || isNaN(n) ? n : n > 0 && n <= 1 && /\./.test(s!) ? n * 100 : n; };
const cell = (v: unknown) => (v instanceof Date ? formatDate(v) : v == null ? "" : String(v));

/** Reads the grid's sheet (Streams, Modules or Milestones; else the first sheet) of an .xlsx into rows for review. */
export async function readSetupSheet(form: FormData): Promise<GridResult> {
  const kind = String(form.get("kind")) as SetupKind;
  await manager(String(form.get("program") ?? ""));
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return { ok: false, message: "Choose an .xlsx file.", errors: [] };
  if (!/\.xlsx$/i.test(file.name)) return { ok: false, message: "Only .xlsx files. In Excel use File › Save As › Excel Workbook, or copy the cells and paste them into the grid.", errors: [] };
  if (file.size > 10_000_000) return { ok: false, message: "The file is over 10 MB.", errors: [] };
  try {
    const wb = await loadWorkbook(await file.arrayBuffer());
    const ws = wb.getWorksheet(SETUP_SHEET[kind]) ?? wb.worksheets[0];
    if (!ws) return { ok: false, message: "The file has no sheets.", errors: [] };
    const m = sheetRows(ws).map((r) => r.map(cell));
    const rows = rowsFromMatrix(kind, m);
    if (!rows.length) return { ok: false, message: `No ${SETUP_SHEET[kind]} rows found under the header on sheet "${ws.name}".`, errors: [] };
    return { ok: true, message: `${rows.length} row${rows.length === 1 ? "" : "s"} read from sheet "${ws.name}". Check them, then Save.`, errors: [], rows };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "The file could not be read.", errors: [] };
  }
}

export async function saveSetupGrid(code: string, kind: SetupKind, rows: GridRow[]): Promise<GridResult> {
  const { user, program } = await manager(code);
  const errors: string[] = [];
  const req = SETUP_COLUMNS[kind].filter((c) => c.required);
  const live = rows.filter((r) => !r._del && Object.entries(r).some(([k, v]) => k !== "id" && v?.trim()));
  live.forEach((r, i) => { for (const c of req) if (!r[c.key]?.trim()) errors.push(`Row ${i + 1}: ${c.label} is empty.`); });
  if (errors.length) return { ok: false, message: "Nothing saved. Fix these rows first.", errors };
  const log: string[] = [];
  let created = 0, updated = 0, removed = 0;
  const ids: (string | null)[] = rows.map(() => null);
  try {
    if (kind === "streams") ({ created, updated, removed } = await saveStreams(program, rows, errors, log, ids));
    else if (kind === "modules") ({ created, updated, removed } = await saveModules(program, rows, errors, log, ids));
    else ({ created, updated, removed } = await saveMilestones(program, rows, errors, log, ids));
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not save.", errors };
  }
  if (errors.length && !created && !updated && !removed) return { ok: false, message: "Nothing saved.", errors, ids };
  if (created + updated + removed) {
    await audit(`${kind.toUpperCase()}_GRID_UPDATED`, {
      userId: user.id, entity: "Program", entityId: program.id, programId: program.id, ref: String(program.number),
      summary: `setup grid ${SETUP_SHEET[kind]}: ${created} added, ${updated} changed, ${removed} removed${log.length ? ` (${log.slice(0, 12).join("; ")}${log.length > 12 ? "…" : ""})` : ""}`.slice(0, 1000),
    });
  }
  revalidatePath(`/programs/${program.code}/setup`);
  revalidatePath(`/programs/${program.code}`);
  const msg = created + updated + removed ? `Saved: ${created} added, ${updated} changed${removed ? `, ${removed} removed` : ""}.` : "No changes.";
  return { ok: true, message: errors.length ? `${msg} Notes on some rows:` : msg, errors, ids };
}

type P = { id: string; number: number; code: string };

async function saveStreams(p: P, rows: GridRow[], errors: string[], log: string[], ids: (string | null)[]) {
  let created = 0, updated = 0, removed = 0;
  const have = await db.stream.findMany({ where: { programId: p.id }, include: { _count: { select: { modules: true, milestones: true, deliverables: true } } } });
  const seen = new Set<string>();
  for (const [i, r] of rows.entries()) {
    const name = (r.name ?? "").trim().slice(0, 80);
    const found = (r.id && have.find((s) => s.id === r.id)) || have.find((s) => s.name.toLowerCase() === name.toLowerCase());
    if (r._del) {
      if (!found) continue;
      const c = found._count;
      if (c.modules + c.milestones + c.deliverables) { errors.push(`${found.name}: has modules or milestones, so it stays.`); continue; }
      await db.stream.delete({ where: { id: found.id } }); removed++; log.push(`removed ${found.name}`); continue;
    }
    if (!name) continue;
    if (seen.has(name.toLowerCase())) { errors.push(`Row ${i + 1}: stream "${name}" is listed twice.`); continue; }
    seen.add(name.toLowerCase());
    const w = pctOf(r.weight);
    if (w != null && (isNaN(w) || w < 0)) { errors.push(`Row ${i + 1}: weight "${r.weight}" is not a number.`); continue; }
    const description = (r.description ?? "").trim().slice(0, 1000) || null;
    if (found) {
      ids[i] = found.id;
      if (found.name !== name || found.weightPct !== (w ?? 0) || (found.description ?? null) !== description) {
        await db.stream.update({ where: { id: found.id }, data: { name, weightPct: w ?? 0, description } });
        updated++; log.push(`${found.name}${found.name !== name ? ` → ${name}` : ""} weight ${found.weightPct || "–"} → ${w ?? "–"}${(found.description ?? null) !== description ? ", description" : ""}`);
      }
    } else {
      let id = `${p.id}.ST-${streamKey(name)}`;
      if (await db.stream.findUnique({ where: { id } })) id = `${id}-${Date.now().toString(36)}`;
      await db.stream.create({ data: { id, programId: p.id, name, weightPct: w ?? 0, description } });
      ids[i] = id;
      created++; log.push(`added ${name}`);
    }
  }
  return { created, updated, removed };
}

async function findLead(text: string | undefined, programId: string) {
  const t = (text ?? "").split("/")[0].trim();
  if (!t) return null;
  if (t.includes("@")) return (await db.user.findUnique({ where: { email: t.toLowerCase() }, select: { id: true } }))?.id ?? undefined;
  const members = await db.membership.findMany({ where: { programId }, include: { user: { select: { id: true, name: true } } } });
  const hit = members.find((m) => m.user.name.toLowerCase() === t.toLowerCase())
    ?? (await db.user.findFirst({ where: { name: { equals: t, mode: "insensitive" }, active: true }, select: { id: true, name: true } }).then((u) => (u ? { user: u } : null)));
  return hit?.user.id ?? undefined; // undefined = named but not found
}

async function saveModules(p: P, rows: GridRow[], errors: string[], log: string[], ids: (string | null)[]) {
  let created = 0, updated = 0, removed = 0;
  const streams = await db.stream.findMany({ where: { programId: p.id } });
  const have = await db.module.findMany({ where: { stream: { programId: p.id } }, include: { _count: { select: { tasks: true, frds: true, tickets: true, scopeItems: true, children: true } } } });
  const byCode = new Map(have.map((m) => [m.code, m]));
  const parents: { id: string; parent: string; row: number; isNew: boolean }[] = [];
  const seen = new Set<string>();
  for (const [i, r] of rows.entries()) {
    const code = (r.code ?? "").trim().toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 12);
    const found = (r.id && have.find((m) => m.id === r.id)) || (code ? byCode.get(code) : undefined);
    if (r._del) {
      if (!found) continue;
      const c = found._count;
      if (c.tasks + c.frds + c.tickets + c.scopeItems + c.children) { errors.push(`${found.code}: has tasks, records or sub-modules, so it stays.`); continue; }
      await db.module.delete({ where: { id: found.id } }); removed++; log.push(`removed ${found.code}`); continue;
    }
    if (!code) continue;
    if (seen.has(code)) { errors.push(`Row ${i + 1}: module code ${code} is listed twice.`); continue; }
    seen.add(code);
    const stream = streams.find((s) => s.name.toLowerCase() === (r.stream ?? "").trim().toLowerCase()) ?? streams.find((s) => s.name.toLowerCase().startsWith((r.stream ?? "").trim().toLowerCase()) && (r.stream ?? "").trim().length >= 3);
    if (!stream) { errors.push(`Row ${i + 1} (${code}): no stream "${r.stream}". Add it on the Streams tab first.`); continue; }
    const w = pctOf(r.weight);
    if (w != null && (isNaN(w) || w < 0)) { errors.push(`Row ${i + 1} (${code}): weight "${r.weight}" is not a number.`); continue; }
    const lead = await findLead(r.lead, p.id);
    if (lead === undefined) errors.push(`Row ${i + 1} (${code}): lead "${r.lead}" is not a Pulse user, so the lead was left as it was.`);
    const data = { name: (r.name ?? "").trim().slice(0, 120), streamId: stream.id, weightPct: w ?? 0, ...(lead !== undefined ? { leadId: lead } : {}) };
    let id: string;
    if (found) {
      id = found.id;
      const diff = [found.code !== code && `code ${found.code} → ${code}`, found.name !== data.name && "name", found.streamId !== data.streamId && "stream", found.weightPct !== data.weightPct && `weight ${found.weightPct || "–"} → ${w ?? "–"}`, lead !== undefined && found.leadId !== lead && "lead"].filter(Boolean);
      if (diff.length) { await db.module.update({ where: { id }, data: { ...data, code } }); updated++; log.push(`${code}: ${diff.join(", ")}`); }
    } else {
      id = `${p.id}.MOD-${code}`;
      if (await db.module.findUnique({ where: { id } })) id = `${id}-${Date.now().toString(36)}`;
      await db.module.create({ data: { id, code, ...data, leadId: lead ?? null } });
      created++; log.push(`added ${code}`);
    }
    ids[i] = id;
    parents.push({ id, parent: (r.parent ?? "").trim().toUpperCase(), row: i + 1, isNew: !found });
  }
  // sub-modules, once every module exists
  const now = await db.module.findMany({ where: { stream: { programId: p.id } }, select: { id: true, code: true, streamId: true, parentId: true } });
  for (const x of parents) {
    const me = now.find((m) => m.id === x.id)!;
    const par = x.parent ? now.find((m) => m.code === x.parent) : null;
    if (x.parent && !par) { errors.push(`Row ${x.row} (${me.code}): no parent module ${x.parent}.`); continue; }
    if (par && (par.id === me.id || par.streamId !== me.streamId)) { errors.push(`Row ${x.row} (${me.code}): the parent must be another module of the same stream.`); continue; }
    // no loops: walk up from the parent
    let up = par, loop = false;
    for (let k = 0; up && k < 50; k++) { if (up.id === me.id) { loop = true; break; } up = now.find((m) => m.id === up!.parentId) ?? null; }
    if (loop) { errors.push(`Row ${x.row} (${me.code}): ${x.parent} already sits under ${me.code}.`); continue; }
    if ((par?.id ?? null) !== me.parentId) {
      await db.module.update({ where: { id: me.id }, data: { parentId: par?.id ?? null } });
      me.parentId = par?.id ?? null;
      if (!x.isNew) { updated++; log.push(`${me.code} under ${x.parent || "its stream"}`); }
    }
  }
  return { created, updated, removed };
}

async function saveMilestones(p: P, rows: GridRow[], errors: string[], log: string[], ids: (string | null)[]) {
  let created = 0, updated = 0, removed = 0;
  const streams = await db.stream.findMany({ where: { programId: p.id } });
  const modules = await db.module.findMany({ where: { stream: { programId: p.id } }, select: { id: true, code: true, streamId: true } });
  const have = await db.milestone.findMany({ where: { programId: p.id }, include: { _count: { select: { tasks: true, gaps: true, deliverables: true } } } });
  const seen = new Set<string>();
  for (const [i, r] of rows.entries()) {
    const code = (r.code ?? "").trim().toUpperCase().slice(0, 10);
    const mod = r.module?.trim() ? modules.find((m) => m.code === r.module!.trim().toUpperCase()) : null;
    if (!r._del && r.module?.trim() && !mod) { errors.push(`Row ${i + 1} (${code}): no module ${r.module}.`); continue; }
    const stream = mod ? streams.find((s) => s.id === mod.streamId)! : r.stream?.trim() ? streams.find((s) => s.name.toLowerCase() === r.stream!.trim().toLowerCase()) : null;
    if (!r._del && r.stream?.trim() && !stream) { errors.push(`Row ${i + 1} (${code}): no stream "${r.stream}".`); continue; }
    const sid = stream?.id ?? null, mid = mod?.id ?? null;
    const found = (r.id && have.find((m) => m.id === r.id)) || have.find((m) => m.code === code && m.streamId === sid && (m.moduleId ?? null) === mid);
    if (r._del) {
      if (!found) continue;
      const c = found._count;
      if (c.tasks + c.gaps + c.deliverables) { errors.push(`${found.ref ?? found.code}: has tasks or deliverables, so it stays.`); continue; }
      await db.milestone.delete({ where: { id: found.id } }); removed++; log.push(`removed ${found.ref ?? found.code}`); continue;
    }
    if (!code) continue;
    const key = `${sid}|${mid}|${code}`;
    if (seen.has(key)) { errors.push(`Row ${i + 1}: ${code} is listed twice for the same stream and module.`); continue; }
    seen.add(key);
    const start = r.start?.trim() ? parseDateInput(r.start) : null, due = r.end?.trim() ? parseDateInput(r.end) : null;
    if (r.start?.trim() && !start) { errors.push(`Row ${i + 1} (${code}): Planned Start "${r.start}" is not a date.`); continue; }
    if (r.end?.trim() && !due) { errors.push(`Row ${i + 1} (${code}): Planned End "${r.end}" is not a date.`); continue; }
    if (start && due && due < start) { errors.push(`Row ${i + 1} (${code}): Planned End is before Planned Start.`); continue; }
    const value = num(r.value), w = pctOf(r.weight);
    if ((value != null && (isNaN(value) || value < 0)) || (w != null && (isNaN(w) || w < 0 || w > 100))) { errors.push(`Row ${i + 1} (${code}): Value or Weight % is not a valid number.`); continue; }
    const data = { name: (r.name ?? "").trim().slice(0, 200), start, due, value, weightPct: w, streamId: sid, moduleId: mid };
    if (found) {
      ids[i] = found.id;
      const same = (a: Date | null, b: Date | null) => (a?.getTime() ?? null) === (b?.getTime() ?? null);
      const diff = [found.code !== code && `code ${found.code} → ${code}`, found.name !== data.name && "name", !same(found.start, start) && `start ${found.start ? formatDate(found.start) : "–"} → ${start ? formatDate(start) : "–"}`,
        !same(found.due, due) && `end ${found.due ? formatDate(found.due) : "–"} → ${due ? formatDate(due) : "–"}`, Number(found.value ?? NaN) !== Number(value ?? NaN) && !(found.value == null && value == null) && "value",
        (found.weightPct ?? null) !== w && "weight", found.streamId !== sid && "stream", (found.moduleId ?? null) !== mid && "module"].filter(Boolean);
      if (diff.length) { await db.milestone.update({ where: { id: found.id }, data: { ...data, code } as Prisma.MilestoneUncheckedUpdateInput }); updated++; log.push(`${found.ref ?? code}: ${diff.join(", ")}`); }
    } else {
      const sk = stream ? stream.id.split(".ST-")[1] ?? streamKey(stream.name) : null;
      const rk = mod ? `${sk}-${mod.code}` : sk;
      let ref: string = milestoneRef(p.number, rk, code), id = `${p.id}.MS-${rk ?? "ALL"}-${code}`;
      if (await db.milestone.findFirst({ where: { OR: [{ id }, { ref }] } })) { const x = Date.now().toString(36); id += `-${x}`; ref += `-${x}`; }
      await db.milestone.create({ data: { id, ref, programId: p.id, code, ...data } });
      ids[i] = id;
      created++; log.push(`added ${ref}`);
    }
  }
  return { created, updated, removed };
}

/** Today's rows of a grid, as text cells (shared by the page and the template download). */
export async function currentRows(programId: string, kind: SetupKind): Promise<GridRow[]> {
  if (kind === "streams") return (await db.stream.findMany({ where: { programId }, orderBy: { id: "asc" } })).map((s) => ({ id: s.id, name: s.name, weight: s.weightPct ? String(s.weightPct) : "", description: s.description ?? "" }));
  if (kind === "modules") {
    const ms = await db.module.findMany({ where: { stream: { programId } }, include: { stream: true, parent: { select: { code: true } } }, orderBy: [{ streamId: "asc" }, { code: "asc" }] });
    const users = new Map((await db.user.findMany({ where: { id: { in: ms.map((m) => m.leadId).filter((x): x is string => !!x) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    return ms.map((m) => ({ id: m.id, stream: m.stream.name, code: m.code, name: m.name, parent: m.parent?.code ?? "", lead: m.leadId ? users.get(m.leadId) ?? "" : "", weight: m.weightPct ? String(m.weightPct) : "" }));
  }
  const ms = await db.milestone.findMany({ where: { programId }, include: { stream: true, module: { select: { code: true } } }, orderBy: [{ code: "asc" }, { streamId: "asc" }] });
  return ms.map((m) => ({
    id: m.id, code: m.code, name: m.name, stream: m.stream?.name ?? "", module: m.module?.code ?? "",
    start: m.start ? formatDate(m.start) : "", end: m.due ? formatDate(m.due) : "", value: m.value != null ? String(Number(m.value)) : "", weight: m.weightPct != null ? String(m.weightPct) : "",
  }));
}
