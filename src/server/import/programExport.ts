import "server-only";
// Download Whole Programme: one .xlsx with every task and the program's master data (streams, modules, milestones,
// team, custom fields) in the Pulse task template's own columns, plus each row's Pulse ID. Edit it in Excel and upload
// it on Import Plan as a Pulse Task Template: rows with a Pulse ID update that record, rows without one are added,
// and the preview lists every change before anything is saved.
import ExcelJS from "exceljs";
import { db } from "@/lib/db";
import { ownerShown } from "@/lib/assignees";
import { treeOrder } from "@/lib/grid";
import { EXPORT_COLUMNS, MASTER_SHEETS, TEMPLATE_COLUMNS, styleHeader } from "./taskTemplate";
import { masterRows } from "./masterSheets";
import { addProgramSheet, setupValues } from "./masterSheetDefs";
import { addDropdowns, colLetter } from "./dropdowns";
import { ROLE_LABEL } from "@/lib/permissions";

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
  const M = await masterRows(programId, { money: opts.money, team: true });
  addProgramSheet(wb, M.program, opts.money);
  sheet("Streams", ["Pulse ID", ...head(MASTER_SHEETS.Streams)], M.Streams.map((r) => [r.id, ...setupValues("streams", r)]));
  sheet("Modules", ["Pulse ID", ...head(MASTER_SHEETS.Modules)], M.Modules.map((r) => [r.id, ...setupValues("modules", r)]));
  const msHead = head(MASTER_SHEETS.Milestones);
  const keep = msHead.map((h) => opts.money || h !== "Value");
  const msCols = ["Pulse ID", "Ref", ...msHead.filter((_, i) => keep[i])];
  const ms = sheet("Milestones", msCols, M.Milestones.map((r) => [r.id, r.ref, ...setupValues("milestones", r).filter((_, i) => keep[i])]), [1, 2]);
  for (const h of ["Planned Start", "Planned End"]) ms.getColumn(msCols.indexOf(h) + 1).numFmt = "dd mmm yyyy";
  sheet("Team", [...head(MASTER_SHEETS.Team), "Name"], M.Team.map((r) => [r["Email *"], r["Role *"], r.Name]), [3]);
  const resCols = head(MASTER_SHEETS.Resources);
  sheet("Resources", resCols, M.Resources.map((r) => resCols.map((h) => (r as Record<string, unknown>)[h] ?? null)), []);
  sheet("Custom Fields", ["Slot", "Label", "Type"], fields.map((f) => [f.slot, f.label, f.type]), [1, 2, 3]);

  // ------------------------------------------------------------ dropdowns (hidden Lists sheet)
  const people = await db.user.findMany({ where: { active: true, OR: [{ memberships: { some: { programId } } }, { tasksOwned: { some: { module: { stream: { programId } } } } }] }, select: { name: true }, orderBy: { name: "asc" } });
  const allocated = M.Resources.map((r) => String(r["Name *"] ?? ""));
  addDropdowns(wb, {
    Streams: streams.map((s) => s.name),
    "Module Codes": streams.flatMap((s) => s.modules.map((m) => m.code)),
    "Module Names": streams.flatMap((s) => s.modules.map((m) => m.name)),
    Milestones: [...new Set(M.Milestones.map((m) => String(m.code)))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
    Owners: [...new Set([...people.map((u) => u.name), ...allocated])].sort((a, b) => a.localeCompare(b)),
    Status: Object.values(STATUS_TEXT),
    Type: ["Task", "Section"],
    Roles: Object.values(ROLE_LABEL),
    "Resource Types": ["Employee", "Contractor", "Customer"],
  });
  // % Complete: a number from 0% to 100%
  const pc = taskCols.indexOf("% Complete") + 1;
  (ws as unknown as { dataValidations: { add(a: string, v: ExcelJS.DataValidation): void } }).dataValidations.add(`${colLetter(pc)}2:${colLetter(pc)}${ws.rowCount + 1000}`, {
    type: "decimal", operator: "between", allowBlank: true, formulae: [0, 1], showErrorMessage: true, errorStyle: "stop", errorTitle: "% Complete", error: "A percentage from 0% to 100%.",
  });

  // ------------------------------------------------------------ Notes
  const notes = wb.addWorksheet("Notes");
  notes.columns = [{ header: "", key: "c", width: 22 }, { header: "", key: "n", width: 110 }];
  const lines: [string, string][] = [
    ["Program", `${program.number} · ${program.name} (${program.code})`],
    ["Exported", `${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC by ${opts.by}, ${ordered.length} rows`],
    ["", ""],
    ["How to update", "Change cells on any sheet, add rows, then on Import Plan choose Pulse Task Template and upload this file. You see every change before anything is saved."],
    ["Columns marked *", "Required. The upload stops on a row missing one and tells you the row."],
    ["Dropdowns", "Stream, Module, Milestone, Owner, Status and Type (and Role, Module Lead on the other sheets) have dropdowns. A new stream, module or milestone can still be typed: Excel warns, and the upload creates it after you confirm."],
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
    lines.push(["", ""], [`${name.toUpperCase()} SHEET`, name === "Team" ? "Existing users and their role in this program." : name === "Resources" ? "People allocated to this program. New people are added; existing ones keep their details and get this allocation." : "Pulse ID first; change names, codes and weights here."]);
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
