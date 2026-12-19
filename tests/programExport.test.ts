import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { EXPORT_COLUMNS, TEMPLATE_COLUMNS, parseTaskTemplate } from "@/server/import/taskTemplate";
import { diffTasks, emptyPreview, roleFromText, type TaskNow } from "@/server/import/diff";

// A workbook shaped like Download Whole Programme: Pulse ID, Ref, Parent ID, Type + the template columns (no Row ID).
const COLS = [...EXPORT_COLUMNS.map(([h]) => h), ...TEMPLATE_COLUMNS.map(([h]) => h).filter((h) => h !== "Row ID"), "Dev ID"];
function book(rows: Record<string, unknown>[]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Tasks");
  ws.addRow(COLS);
  for (const r of rows) ws.addRow(COLS.map((c) => (r[c.replace(/ \*$/, "")] ?? null) as ExcelJS.CellValue));
  const st = wb.addWorksheet("Streams");
  st.addRow(["Pulse ID", "Stream *", "Weight %"]);
  st.addRow(["P1.ST-SAP", "SAP Stabilisation Renamed", 100]);
  return wb;
}
const base = { Stream: "SAP Stabilisation Renamed", "Module Code": "PS" };

describe("whole-programme export re-upload", () => {
  const wb = book([
    { ...base, "Pulse ID": "P1.S1", Type: "Section", Task: "A. Design" },
    { ...base, "Pulse ID": "P1.T1", Ref: "2001-TSK-0001", "Parent ID": "P1.S1", Type: "Task", Section: "A. Design", Task: "Budget workflow", Owner: "Ishaan Bhat", "% Complete": 0.5, Status: "In Progress", "Dev ID": "" },
    { ...base, "Pulse ID": "P1.T2", "Parent ID": "P1.T1", Type: "Task", Task: "Sub step", "% Complete": 1, "Dev ID": "D-9" },
    { ...base, Section: "A. Design", Task: "Added in Excel" },
    { ...base, "Parent ID": "P1.GONE", Task: "Under a task not in the file" },
    { ...base, "Pulse ID": "P1.T1", Task: "Copied row keeps the ID" },
  ]);
  const p = parseTaskTemplate(wb, "export.xlsx");

  it("keeps Pulse IDs, parents and types; the ID columns are not custom fields", () => {
    expect(p.origin).toBe("TEMPLATE");
    expect(p.customFields.map((f) => f.label)).toEqual(["Dev ID"]);
    const [s1, t1, t2, added, orphan] = p.tasks;
    expect(p.tasks).toHaveLength(5); // the copied row with a repeated Pulse ID is skipped
    expect(p.issues["same Pulse ID twice: later row skipped (copy rows without their Pulse ID)"]).toBe(1);
    expect(s1).toMatchObject({ id: "P1.S1", kind: "SECTION", parentKey: null });
    expect(t1).toMatchObject({ id: "P1.T1", parentKey: s1.key, pct: 0.5, status: "IN_PROGRESS", custom: { 1: "" } });
    expect(t2).toMatchObject({ id: "P1.T2", parentKey: t1.key, status: "COMPLETE", custom: { 1: "D-9" } });
    expect(added.id).toBeUndefined();
    expect(added.parentKey).toBe(s1.key); // Section text joins the existing Section row, no new section
    expect(orphan.parentId).toBe("P1.GONE");
    expect(p.tasks.filter((t) => t.kind === "SECTION")).toHaveLength(1);
    expect(p.streams[0]).toMatchObject({ id: "P1.ST-SAP", name: "SAP Stabilisation Renamed" });
  });

  it("gives rows added in Excel the same key on every upload of the file", () => {
    const again = parseTaskTemplate(wb, "export.xlsx");
    expect(again.tasks[3].key).toBe(p.tasks[3].key);
  });

  it("previews only real changes, field by field", () => {
    const was = (t: Partial<TaskNow> & { id: string }): TaskNow => ({ ref: null, kind: "TASK", title: "", detail: null, owner: null, moduleCode: "PS", milestone: null, parentId: null,
      plannedStart: null, plannedEnd: null, actualStart: null, actualEnd: null, pct: 0, status: "NOT_STARTED", gaps: [], custom: {}, ...t });
    const now = new Map<string, TaskNow>([
      ["P1.S1", was({ id: "P1.S1", kind: "SECTION", title: "A. Design" })],
      ["P1.T1", was({ id: "P1.T1", ref: "2001-TSK-0001", parentId: "P1.S1", title: "Budget workflow", owner: "ishaan bhat", pct: 0.5, status: "IN_PROGRESS", custom: { "dev id": "" } })],
      ["P1.T2", was({ id: "P1.T2", parentId: "P1.T1", title: "Sub step", pct: 0.4, status: "IN_PROGRESS", custom: { "dev id": "D-1" } })],
    ]);
    const byKey = new Map(p.tasks.map((t) => [t.key, t]));
    const idOf = (t: { key: string; id?: string }) => t.id ?? `P1.${t.key}`;
    const pv = emptyPreview();
    diffTasks(pv, p.tasks, now, idOf, (t) => (t.parentKey ? idOf(byKey.get(t.parentKey)!) : t.parentId ?? null), (s) => p.customFields.find((f) => String(f.slot) === s)?.label, (id) => id ?? "(top level)");
    expect(pv.counts.tasks).toEqual({ new: 2, changed: 1, same: 2 });
    const changed = pv.rows.find((r) => r.action === "CHANGED")!;
    expect(changed.changes.map((c) => [c.field, c.from, c.to])).toEqual([["% Complete", "40%", "100%"], ["Status", "In Progress", "Complete"], ["Dev ID", "D-1", "D-9"]]);
  });

  it("reads Team roles by label, code or short form", () => {
    expect(roleFromText("Program Manager")).toBe("PROGRAM_MGR");
    expect(roleFromText("cust_pm")).toBe("CUST_PM");
    expect(roleFromText("CPM")).toBe("CUST_PM");
    expect(roleFromText("Wizard")).toBeNull();
  });
});
