import "server-only";
// Upload step for template / whole-programme files: checks every Pulse ID against the program (an ID from another
// program, or one that no longer exists, becomes a new row: never an update elsewhere) and builds the change preview
// shown before anything is saved.
import { db } from "@/lib/db";
import { isoDate } from "@/lib/dates";
import { ownerShown, splitOwners } from "@/lib/assignees";
import { ROLE_LABEL } from "@/lib/permissions";
import type { ParsedProgram } from "./eepWorkbook";
import { addRow, diffTasks, emptyPreview, fieldChanges, roleFromText, type ChangePreview, type TaskNow } from "./diff";

export type { ChangePreview } from "./diff";

const day = (x: Date | null) => (x ? isoDate(x) : null);

/** Task id a parsed row writes to (same rule as writeProgram). */
export const taskIdOf = (pid: string, t: { key: string; id?: string }) => t.id ?? `${pid}.${t.key}`;

export async function prepareTemplateImport(programId: string, p: ParsedProgram): Promise<ChangePreview> {
  const pid = programId;
  const issue = (k: string) => { p.issues[k] = (p.issues[k] ?? 0) + 1; };
  const problems = (p.problems ??= []);
  const flag = (row: number | null, column: string, value: string, message: string, level: "error" | "warning" = "warning", sheet = "Tasks") =>
    problems.push({ sheet, row, column, value: value.slice(0, 80), message, level });
  const pv = emptyPreview();

  // ---------------------------------------------------------------- master data
  const streams = await db.stream.findMany({ where: { programId: pid } });
  const modules = await db.module.findMany({ where: { stream: { programId: pid } }, include: { stream: { select: { name: true } } } });
  const milestones = await db.milestone.findMany({ where: { programId: pid } });
  for (const s of p.streams) if (s.id && !streams.some((x) => x.id === s.id)) { issue("Streams sheet: Pulse ID not in this program, row treated as new"); delete s.id; }
  for (const m of p.modules) if (m.id && !modules.some((x) => x.id === m.id)) { issue("Modules sheet: Pulse ID not in this program, row treated as new"); delete m.id; }
  for (const m of p.milestones) if (m.id && !milestones.some((x) => x.id === m.id)) { issue("Milestones sheet: Pulse ID not in this program, row treated as new"); delete m.id; }

  // A stream renamed on the Streams sheet (row with its Pulse ID) while Modules or Tasks still say the old name:
  // the old name means the same stream, not a new one.
  for (const s of p.streams) {
    const was = s.id ? streams.find((x) => x.id === s.id) : null;
    if (!was || was.name === s.name) continue;
    for (const dup of p.streams.filter((x) => x !== s && !x.id && x.name === was.name)) {
      for (const m of p.modules) if (m.streamKey === dup.key) m.streamKey = s.key;
      for (const m of p.milestones) if (m.streamKey === dup.key) m.streamKey = s.key;
      for (const g of p.gaps) if (g.milestone?.streamKey === dup.key) g.milestone.streamKey = s.key;
      p.streams.splice(p.streams.indexOf(dup), 1);
    }
  }
  const streamName = new Map(p.streams.map((s) => [s.key, s.name]));
  const dbStreamOf = (key: string) => { const s = p.streams.find((x) => x.key === key); return s ? streams.find((x) => (s.id ? x.id === s.id : x.id === `${pid}.ST-${s.key}` || x.name === s.name)) : undefined; };
  for (const s of p.streams) {
    const was = dbStreamOf(s.key);
    if (!was) { pv.counts.streams.new++; addRow(pv, { what: "Stream", ref: "new", title: s.name, action: "NEW", changes: [] }); continue; }
    const ch = fieldChanges([["Stream", was.name, s.name], ["Weight %", was.weightPct, s.weightPct], ...(s.description ? [["Description", was.description, s.description] as [string, unknown, unknown]] : [])]);
    if (!ch.length) pv.counts.streams.same++;
    else { pv.counts.streams.changed++; addRow(pv, { what: "Stream", ref: "", title: was.name, action: "CHANGED", changes: ch }); }
  }
  const leads = await db.user.findMany({ where: { id: { in: modules.map((m) => m.leadId).filter((x): x is string => !!x) } }, select: { id: true, email: true, name: true } });
  for (const m of p.modules) {
    const was = modules.find((x) => (m.id ? x.id === m.id : x.code === m.code));
    if (!was) { pv.counts.modules.new++; addRow(pv, { what: "Module", ref: "new", title: `${m.code} ${m.name}`, action: "NEW", changes: [] }); continue; }
    const ch = fieldChanges([
      ["Module Code", was.code, m.code], ["Module Name", was.name, m.name],
      // Same stream (also when it is being renamed) = no change; another stream = its name in the file.
      ["Stream", was.stream.name, dbStreamOf(m.streamKey)?.id === was.streamId ? was.stream.name : streamName.get(m.streamKey)], ["Weight %", was.weightPct, m.weightPct],
      ...(m.leadEmail ? [["Module Lead", leads.find((l) => l.id === was.leadId)?.email ?? null, m.leadEmail] as [string, unknown, unknown]] : []),
      ...(m.leadName ? [["Module Lead", leads.find((l) => l.id === was.leadId)?.name ?? null, m.leadName] as [string, unknown, unknown]] : []),
      ...(m.parentCode ? [["Parent Module Code", modules.find((x) => x.id === was.parentId)?.code ?? null, m.parentCode] as [string, unknown, unknown]] : []),
    ]);
    if (!ch.length) pv.counts.modules.same++;
    else { pv.counts.modules.changed++; addRow(pv, { what: "Module", ref: was.code, title: was.name, action: "CHANGED", changes: ch }); }
  }
  const streamIdOfKey = (k: string | null) => (k ? streams.find((x) => x.id === `${pid}.ST-${k}` || x.name === streamName.get(k))?.id ?? `new:${k}` : null);
  for (const m of p.milestones) {
    const modId = m.moduleCode ? modules.find((x) => x.code === m.moduleCode)?.id ?? `new:${m.moduleCode}` : null;
    const was = milestones.find((x) => (m.id ? x.id === m.id : x.code === m.code && x.streamId === streamIdOfKey(m.streamKey) && (x.moduleId ?? null) === modId));
    if (!was) { pv.counts.milestones.new++; addRow(pv, { what: "Milestone", ref: "new", title: `${m.code} ${m.name}`, action: "NEW", changes: [] }); continue; }
    const ch = fieldChanges([
      ["Milestone Code", was.code, m.code], ["Milestone Name", was.name, m.name],
      ...(m.start ? [["Planned Start", day(was.start), m.start] as [string, unknown, unknown]] : []),
      ...(m.due ? [["Planned End", day(was.due), m.due] as [string, unknown, unknown]] : []),
      ...(m.weightPct != null ? [["Weight %", was.weightPct, m.weightPct] as [string, unknown, unknown]] : []),
      ...(m.value != null ? [["Value", was.value == null ? null : Number(was.value), m.value] as [string, unknown, unknown]] : []),
    ]);
    if (!ch.length) pv.counts.milestones.same++;
    else { pv.counts.milestones.changed++; addRow(pv, { what: "Milestone", ref: was.ref ?? was.code, title: was.name, action: "CHANGED", changes: ch }); }
  }

  // ---------------------------------------------------------------- tasks
  const rows = await db.task.findMany({
    where: { module: { stream: { programId: pid } } },
    select: {
      id: true, ref: true, kind: true, title: true, detail: true, ownerName: true, parentId: true, plannedStart: true, plannedEnd: true, actualStart: true, actualEnd: true,
      pctComplete: true, status: true, custom: true, owner: { select: { name: true } }, module: { select: { code: true } }, milestone: { select: { code: true } },
      gaps: { select: { gap: { select: { gapCode: true } } } },
    },
  });
  const fields = await db.customField.findMany({ where: { programId: pid } });
  const now = new Map<string, TaskNow>(rows.map((t) => {
    const c = (t.custom && typeof t.custom === "object" && !Array.isArray(t.custom) ? t.custom : {}) as Record<string, unknown>;
    return [t.id, {
      id: t.id, ref: t.ref, kind: t.kind, title: t.title, detail: t.detail, owner: ownerShown(t.ownerName, t.owner?.name), moduleCode: t.module.code, milestone: t.milestone?.code ?? null,
      parentId: t.parentId, plannedStart: day(t.plannedStart), plannedEnd: day(t.plannedEnd), actualStart: day(t.actualStart), actualEnd: day(t.actualEnd),
      pct: t.pctComplete, status: t.status, gaps: t.gaps.map((g) => g.gap.gapCode),
      custom: Object.fromEntries(fields.map((f) => [f.label.toLowerCase(), c[String(f.slot)] == null ? "" : String(c[String(f.slot)])])),
    }];
  }));
  for (const t of p.tasks) {
    if (t.id && !now.has(t.id)) {
      issue("Pulse ID not in this program (deleted, or from another program): row added as new");
      flag(t.srcRowNo, "Pulse ID", t.id, "no such row in this program (deleted, or copied from another program). Clear the Pulse ID to add it as a new row", "error");
      delete t.id;
    }
    if (t.parentId && !now.has(t.parentId)) { issue("Parent ID not in this program: row put at the top level"); flag(t.srcRowNo, "Parent ID", t.parentId, "no such row in this program: the row goes to the top level"); t.parentId = null; }
    const was = t.id ? now.get(t.id) : now.get(`${pid}.${t.key}`);
    if (was && was.kind !== t.kind) { issue("Type can't change on an existing row: kept as it is"); flag(t.srcRowNo, "Type", t.kind === "SECTION" ? "Section" : "Task", "an existing row keeps its type"); t.kind = was.kind as "SECTION" | "TASK"; }
  }
  const byKey = new Map(p.tasks.map((t) => [t.key, t]));
  const idOf = (t: { key: string; id?: string }) => taskIdOf(pid, t);
  const parentOf = (t: ParsedProgram["tasks"][number]) => (t.parentKey && byKey.has(t.parentKey) ? idOf(byKey.get(t.parentKey)!) : t.parentId ?? null);
  const fileTitle = new Map(p.tasks.map((t) => [idOf(t), t.title]));
  const refOf = (id: string | null) => {
    if (!id) return "(top level)";
    const t = now.get(id);
    return t ? (t.ref ?? `Section "${t.title}"`) : `new "${fileTitle.get(id) ?? "?"}"`;
  };
  const labelOf = (slot: string) => p.customFields.find((f) => String(f.slot) === slot)?.label;
  diffTasks(pv, p.tasks, now, idOf, parentOf, labelOf, refOf);
  const inFile = new Set(p.tasks.map(idOf));
  pv.notInFile = rows.filter((r) => !inFile.has(r.id)).length;

  // ---------------------------------------------------------------- team
  if (p.members?.length) {
    const users = await db.user.findMany({ where: { email: { in: p.members.map((m) => m.email) } }, include: { memberships: { where: { programId: pid } } } });
    for (const m of p.members) {
      const u = users.find((x) => x.email === m.email);
      const role = roleFromText(m.role);
      const had = u?.memberships[0]?.role;
      if (!u || !role) { addRow(pv, { what: "Team", ref: m.email, title: m.email, action: "NEW", changes: [{ field: "Skipped", from: "", to: !u ? "no Pulse account with this email" : `role "${m.role}" not known` }] }); continue; }
      if (had === role) { pv.counts.team.same++; continue; }
      if (had) { pv.counts.team.changed++; addRow(pv, { what: "Team", ref: m.email, title: u.name, action: "CHANGED", changes: [{ field: "Role", from: ROLE_LABEL[had], to: ROLE_LABEL[role] }] }); }
      else { pv.counts.team.new++; addRow(pv, { what: "Team", ref: m.email, title: u.name, action: "NEW", changes: [{ field: "Role", from: "", to: ROLE_LABEL[role] }] }); }
    }
  }
  // ---------------------------------------------------------------- things the upload would create, and owners Pulse doesn't know
  for (const s of p.streams) if (!dbStreamOf(s.key)) flag(null, "Stream", s.name, "new stream: it will be created", "warning", "Streams / Tasks");
  for (const m of p.modules) if (!modules.some((x) => (m.id ? x.id === m.id : x.code === m.code))) flag(null, "Module Code", m.code, `new module "${m.name}": it will be created`, "warning", "Modules / Tasks");
  for (const m of p.milestones) if (!m.id && !milestones.some((x) => x.code === m.code)) flag(null, "Milestone", m.code, "new milestone: it will be created", "warning", "Milestones / Tasks");
  const names = new Set([
    ...(await db.user.findMany({ where: { active: true }, select: { name: true } })).map((u) => u.name.toLowerCase()),
    ...(await db.resource.findMany({ select: { name: true } })).map((r) => r.name.toLowerCase()),
  ]);
  const unknown = new Map<string, number[]>();
  for (const t of p.tasks) {
    if (t.kind !== "TASK" || !t.ownerName) continue;
    const was = now.get(idOf(t));
    if (was && (was.owner ?? "").toLowerCase() === t.ownerName.toLowerCase()) continue; // unchanged owner: not this upload's problem
    for (const n of splitOwners(t.ownerName)) if (!names.has(n.toLowerCase())) unknown.set(n, [...(unknown.get(n) ?? []), t.srcRowNo ?? 0]);
  }
  for (const [n, rowsOf] of unknown) flag(rowsOf[0] || null, "Owner", n, `not a Pulse user or resource${rowsOf.length > 1 ? ` (${rowsOf.length} rows)` : ""}: saved as text, nobody is assigned`);
  p.preview = pv;
  return pv;
}
