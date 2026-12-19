import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { addDropdowns, colLetter, type PlanLists } from "@/server/import/dropdowns";
import { EXPORT_COLUMNS, TEMPLATE_COLUMNS, parseTaskTemplate } from "@/server/import/taskTemplate";

const COLS: string[] = [...EXPORT_COLUMNS.map(([h]) => h), ...TEMPLATE_COLUMNS.map(([h]) => h).filter((h) => h !== "Row ID")];
const lists: PlanLists = {
  Streams: ["SAP"], "Module Codes": ["PS", "MM"], "Module Names": ["Project System"], Milestones: ["M1", "M2"], Owners: ["Umar"],
  Status: ["Not Started", "In Progress", "On Hold", "Complete"], Type: ["Task", "Section"], Roles: ["Engineer"], "Resource Types": ["Employee"],
};

describe("Download Plan dropdowns", () => {
  it("adds a hidden Lists sheet and list validations on the selectable columns, and survives a save", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Tasks");
    ws.addRow(COLS);
    ws.addRow(COLS.map(() => null));
    const added = addDropdowns(wb, lists, 10);
    const at = (h: string) => colLetter(COLS.indexOf(h) + 1);
    expect(added).toEqual(expect.arrayContaining([`Tasks!${at("Status")}`, `Tasks!${at("Milestone")}`, `Tasks!${at("Module Code *")}`, `Tasks!${at("Owner")}`, `Tasks!${at("Stream")}`, `Tasks!${at("Type")}`]));
    const back = new ExcelJS.Workbook();
    await back.xlsx.load((await wb.xlsx.writeBuffer()) as ArrayBuffer);
    expect(back.getWorksheet("Lists")!.state).toBe("hidden");
    const dv = (back.getWorksheet("Tasks") as unknown as { dataValidations: { model: Record<string, ExcelJS.DataValidation> } }).dataValidations.model;
    const status = Object.entries(dv).find(([k]) => k.startsWith(`${at("Status")}`))![1];
    expect(status).toMatchObject({ type: "list", errorStyle: "stop" });
    expect(status.formulae[0]).toMatch(/^Lists!\$F\$2:\$F\$5$/);
    const ms = Object.entries(dv).find(([k]) => k.startsWith(`${at("Milestone")}`))![1];
    expect(ms.errorStyle).toBe("warning");
  });

  it("column letters past Z", () => {
    expect([colLetter(1), colLetter(26), colLetter(27), colLetter(52), colLetter(53)]).toEqual(["A", "Z", "AA", "AZ", "BA"]);
  });
});

describe("Update Plan validation", () => {
  it("lists row-level errors and warnings", () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Tasks");
    ws.addRow(COLS);
    const row = (o: Record<string, unknown>) => ws.addRow(COLS.map((c) => (o[c.replace(/ \*$/, "")] ?? null) as ExcelJS.CellValue));
    row({ "Module Code": "PS", Task: "Good", Status: "In Progress", "% Complete": 0.4 });
    row({ "Module Code": "PS", Task: "Bad status", Status: "Doing" });
    row({ "Module Code": "PS", Task: "Bad date", "Planned Start": "next week" });
    row({ "Module Code": "PS", Task: "Ends early", "Planned Start": new Date(Date.UTC(2027, 1, 10)), "Planned End": new Date(Date.UTC(2027, 1, 1)) });
    row({ "Module Code": "PS", Task: "Too much", "% Complete": 150 });
    row({ Task: "No module" });
    row({ "Module Code": "PS", Task: "Odd type", Type: "Epic" });
    const p = parseTaskTemplate(wb, "plan.xlsx");
    const got = p.problems!.map((x) => [x.row, x.column, x.level]);
    expect(got).toEqual(expect.arrayContaining([
      [3, "Status", "error"], [4, "Planned Start", "error"], [5, "Planned End", "warning"], [6, "% Complete", "error"], [7, "Module Code", "error"], [8, "Type", "error"],
    ]));
    expect(p.problems!.some((x) => x.row === 2)).toBe(false);
  });
});
