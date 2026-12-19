import "server-only";
// Download Whole Programme: one .xlsx with every task and the program's master data (streams, modules, milestones,
// team, custom fields) in the Pulse task template's own columns, plus each row's Pulse ID. Edit it in Excel and upload
// it on Import Plan as a Pulse Task Template: rows with a Pulse ID update that record, rows without one are added,
// and the preview lists every change before anything is saved.
import ExcelJS from "exceljs";
import { db } from "@/lib/db";
import { ownerShown } from "@/lib/assignees";
import { treeOrder } from "@/lib/grid";
import { ROLE_LABEL } from "@/lib/permissions";
import { EXPORT_COLUMNS, MASTER_SHEETS, TEMPLATE_COLUMNS, styleHeader } from "./taskTemplate";

const STATUS_TEXT: Record<string, string> = { NOT_STARTED: "Not Started", IN_PROGRESS: "In Progress", ON_HOLD: "On Hold", COMPLETE: "Complete" };
const ID_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEDEFF2" } };
const day = (x: Date | null) => (x ? new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate())) : null);
const head = (cols: readonly (readonly [string, string])[]) => cols.map(([h]) => h);

/** Builds the workbook. `money` adds milestone values (only for roles that may see money). */
export async function buildProgramExport(programId: string, opts: { money: boolean; by: string }) {
  const program = await db.program.findUniqueOrThrow({ where: { id: programId } });
  const fields = await db.customField.findMany({ where: { programId }, orderBy: { slot: "asc" } });
  const streams = await db.stream.findMany({
    where: { programId }, orderBy: [{ weightPct: "desc" }, { name: "asc" }],
    include: { modules: { orderBy: { code: "asc" } } },
  });
  const moduleById = new Map(streams.flatMap((s) => s.modules.map((m) => [m.id, { ...m, stream: s.name }] as const)));
  const tasks = await db.task.findMany({
    where: { module: { stream: { programId } } },
    include: { owner: { select: { name: true } }, milestone: { select: { code: true } }, gaps: { include: { gap: { select: { gapCode: true } } } } },
  });
  const ordered = treeOrder(tasks, streams.flatMap((s) => s.modules.map((m) => m.id)));
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const leads = await db.user.findMany({ where: { id: { in: [...moduleById.values()].map((m) => m.leadId).filter((x): x is string => !!x) } }, select: { id: true, email: true } });
  const milestones = await db.milestone.findMany({ where: { programId }, orderBy: [{ due: "asc" }, { code: "asc" }], include: { stream: { select: { name: true } } } });
  const team = await db.membership.findMany({ where: { programId, user: { active: true } }, include: { user: { select: { name: true, email: true } } }, orderBy: { user: { name: "asc" } } });

  const wb = new ExcelJS.Workbook();
  wb.creator = "Orane Pulse";
  wb.created = new Date();

  // ------------------------------------------------------------ Tasks
  const taskCols = [...head(EXPORT_COLUMNS), ...head(TEMPLATE_COLUMNS).filter((h) => h !== "Row ID"), ...fields.map((f) => f.label)];
  const ws = wb.addWorksheet("Tasks", { views: [{ state: "frozen", ySplit: 1, xSplit: 4 }], properties: { outlineLevelRow: 2 } });
  ws.columns = taskCols.map((h) => ({ header: h, key: h, width: h === "Task *" ? 60 : h === "Detail" ? 40 : h === "Pulse ID" || h === "Parent ID" ? 26 : Math.max(12, h.length + 4) }));
  for (const t of ordered) {
    const m = moduleById.get(t.moduleId)!;
    const section = (() => { for (let p = t.parentId ? byId.get(t.parentId) : undefined; p; p = p.parentId ? byId.get(p.parentId) : undefined) if (p.kind === "SECTION") return p.title; return null; })();
    const c = (t.custom && typeof t.custom === "object" && !Array.isArray(t.custom) ? t.custom : {}) as Record<string, unknown>;
    const isSection = t.kind === "SECTION";
    const values: Record<string, unknown> = {
      "Pulse ID": t.id, Ref: t.ref, "Parent ID": t.parentId, Type: isSection ? "Section" : "Task",
      Stream: m.stream, "Module Code *": m.code, "Module Name": m.name, Section: isSection ? null : section, "Task *": t.title, Detail: t.detail,
      Owner: isSection ? null : ownerShown(t.ownerName, t.owner?.name), Milestone: t.milestone?.code ?? null,
      "Planned Start": day(t.plannedStart), "Planned End": day(t.plannedEnd), "Actual Start": day(t.actualStart), "Actual End": day(t.actualEnd),
      "% Complete": isSection ? null : t.pctComplete, Status: isSection ? null : STATUS_TEXT[t.status] ?? t.status, "Gap IDs": t.gaps.map((g) => g.gap.gapCode).join(", ") || null,
      ...Object.fromEntries(fields.map((f) => [f.label, c[String(f.slot)] == null || c[String(f.slot)] === "" ? null : String(c[String(f.slot)])])),
    };
    const row = ws.addRow(taskCols.map((h) => values[h] ?? null));
    if (isSection) row.font = { bold: true };
    if (t.depth) { row.outlineLevel = Math.min(7, t.depth); row.getCell(taskCols.indexOf("Task *") + 1).alignment = { indent: t.depth * 2 }; }
  }
  for (const h of ["Planned Start", "Planned End", "Actual Start", "Actual End"]) ws.getColumn(taskCols.indexOf(h) + 1).numFmt = "dd mmm yyyy";
  ws.getColumn(taskCols.indexOf("% Complete") + 1).numFmt = "0%";
  finish(ws, taskCols.length, ["Pulse ID", "Ref", "Parent ID"].map((h) => taskCols.indexOf(h) + 1));

  // ------------------------------------------------------------ master data
  const sheet = (name: string, cols: string[], rows: unknown[][], idCols: number[] = [1]) => {
    const sh = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
    sh.columns = cols.map((h) => ({ header: h, key: h, width: h === "Pulse ID" ? 26 : Math.max(14, h.length + 6) }));
    for (const r of rows) sh.addRow(r);
    finish(sh, cols.length, idCols);
    return sh;
  };
  sheet("Streams", ["Pulse ID", ...head(MASTER_SHEETS.Streams)], streams.map((s) => [s.id, s.name, s.weightPct || null]));
  sheet("Modules", ["Pulse ID", ...head(MASTER_SHEETS.Modules)], streams.flatMap((s) => s.modules.map((m) => [m.id, s.name, m.code, m.name, m.weightPct || null, leads.find((l) => l.id === m.leadId)?.email ?? null])));
  const msCols = ["Pulse ID", "Ref", ...head(MASTER_SHEETS.Milestones).filter((h) => opts.money || h !== "Value")];
  const ms = sheet("Milestones", msCols, milestones.map((m) => {
    const v: Record<string, unknown> = { "Pulse ID": m.id, Ref: m.ref, "Milestone Code *": m.code, "Milestone Name *": m.name, Stream: m.stream?.name ?? null, "Due Date": day(m.due), Value: m.value == null ? null : Number(m.value), "Weight %": m.weightPct };
    return msCols.map((h) => v[h] ?? null);
  }), [1, 2]);
  ms.getColumn(msCols.indexOf("Due Date") + 1).numFmt = "dd mmm yyyy";
  sheet("Team", [...head(MASTER_SHEETS.Team), "Name"], team.map((m) => [m.user.email, ROLE_LABEL[m.role], m.user.name]), [3]);
  sheet("Custom Fields", ["Slot", "Label", "Type"], fields.map((f) => [f.slot, f.label, f.type]), [1, 2, 3]);

  // ------------------------------------------------------------ Notes
  const notes = wb.addWorksheet("Notes");
  notes.columns = [{ header: "", key: "c", width: 22 }, { header: "", key: "n", width: 110 }];
  const lines: [string, string][] = [
    ["Program", `${program.number} · ${program.name} (${program.code})`],
    ["Exported", `${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC by ${opts.by}, ${ordered.length} rows`],
    ["", ""],
    ["How to update", "Change cells on any sheet, add rows, then on Import Plan choose Pulse Task Template and upload this file. You see every change before anything is saved."],
    ["Columns marked *", "Required. Rows missing one are skipped and counted in the preview."],
    ["Grey columns", "Set by Pulse. Don't change Pulse ID: it is how a row finds its record. Leave it blank on rows you add."],
    ["New rows", "Add a row without a Pulse ID. Put it under a section or task by copying that row's Pulse ID into Parent ID, or by typing the section's title in Section."],
    ["Deleting", "Removing a row from the file does not delete it in Pulse (the preview counts these rows). Delete in the Plan Grid."],
    ["Not in the file", "Dependencies, links to other places, comments and documents stay as they are."],
    ["Team", "Changes roles of existing Pulse users, or adds them, within the roles you may give. Name is for reading only."],
    ["Custom Fields", "For reading. Rename or add fields under Program › Custom Fields; a task column with a field's label fills it."],
    ["", ""],
    ["TASKS SHEET", ""],
    ...EXPORT_COLUMNS.map(([c, n]) => [c, n] as [string, string]),
    ...TEMPLATE_COLUMNS.filter(([c]) => c !== "Row ID").map(([c, n]) => [c, n] as [string, string]),
  ];
  for (const [name, cols] of Object.entries(MASTER_SHEETS)) {
    lines.push(["", ""], [`${name.toUpperCase()} SHEET`, name === "Team" ? "Existing users and their role in this program." : "Pulse ID first; change names, codes and weights here."]);
    for (const [c, n] of cols) if (opts.money || c !== "Value") lines.push([c, n]);
  }
  for (const l of lines) notes.addRow(l);
  notes.eachRow((r) => { const v = String(r.getCell(1).value ?? ""); if (/SHEET$/.test(v) || r.number <= 2) r.font = { bold: true }; });
  notes.getColumn(2).alignment = { wrapText: true, vertical: "top" };

  return { buffer: Buffer.from(await wb.xlsx.writeBuffer()), rows: ordered.length, number: program.number };
}

/** Header styles (required columns starred red by styleHeader), grey Pulse-managed columns, filters. */
function finish(ws: ExcelJS.Worksheet, width: number, idCols: number[]) {
  styleHeader(ws);
  for (const c of idCols) {
    const col = ws.getColumn(c);
    col.eachCell({ includeEmpty: false }, (cell, rowNo) => { if (rowNo > 1) { cell.fill = ID_FILL; cell.font = { color: { argb: "FF6B778C" } }; } });
    ws.getRow(1).getCell(c).fill = ID_FILL;
  }
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: width } };
}
