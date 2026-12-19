import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { buildTemplate, parseTaskTemplate } from "@/server/import/taskTemplate";

async function load(buf: Buffer) { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf as unknown as ArrayBuffer); return wb; }

describe("task template", () => {
  it("has the master sheets and stars the required columns", async () => {
    const wb = await load(await buildTemplate(["Dev ID"]));
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Program", "Streams", "Modules", "Milestones", "Team", "Resources", "Tasks", "Notes"]);
    const head = (n: string) => (wb.getWorksheet(n)!.getRow(1).values as string[]).slice(1);
    expect(head("Tasks")).toContain("Module Code *");
    expect(head("Tasks")).toContain("Task *");
    expect(head("Tasks")).toContain("Dev ID");
    expect(head("Modules")).toEqual(["Stream *", "Module Code *", "Module Name *", "Parent Module Code", "Module Lead", "Weight %"]);
    expect(head("Milestones")).toEqual(["Milestone Code *", "Milestone Name *", "Stream", "Module Code", "Planned Start", "Planned End", "Value", "Weight %"]);
    expect(head("Resources")[0]).toBe("Name *");
    expect(head("Team")).toEqual(["Email *", "Role *"]);
  });

  it("imports master setup with no tasks", async () => {
    const wb = await load(await buildTemplate());
    wb.getWorksheet("Tasks")!.spliceRows(2, 1); // drop the example task
    wb.getWorksheet("Streams")!.addRows([["SAP Stabilisation", 60], ["Digital Apps", null]]);
    wb.getWorksheet("Modules")!.addRows([["SAP Stabilisation", "mm", "Materials Management", null, "ml2@orane.in", null], ["Digital Apps", "SEMS", "", null, null, null]]);
    wb.getWorksheet("Milestones")!.addRows([["M1", "Blueprint Sign-Off", "", "", "0101", "3103", 50000, 30]]);
    wb.getWorksheet("Team")!.addRows([["a@b.com", "Engineer"], ["", "Engineer"]]);
    const p = parseTaskTemplate(wb);
    expect(p.tasks).toHaveLength(0);
    expect(p.streams.map((s) => [s.name, s.weightPct])).toEqual([["SAP Stabilisation", 60], ["Digital Apps", 40]]);
    expect(p.modules).toHaveLength(1);
    expect(p.modules[0]).toMatchObject({ code: "MM", name: "Materials Management", leadEmail: "ml2@orane.in", weightPct: 100 });
    expect(p.milestones[0]).toMatchObject({ streamKey: null, code: "M1", value: 50000, weightPct: 30 });
    expect(p.milestones[0].due).toMatch(/-03-31$/);
    expect(p.milestones[0].start).toMatch(/-01-01$/);
    expect(p.members).toEqual([{ email: "a@b.com", role: "Engineer" }]);
    expect(Object.keys(p.issues).join(" ")).toMatch(/Modules sheet.*skipped/);
  });

  it("still reads old files without stars, and tasks reuse a whole-program milestone", async () => {
    const wb = await load(await buildTemplate());
    const t = wb.getWorksheet("Tasks")!;
    t.getRow(1).getCell(3).value = "Module Code"; t.getRow(1).getCell(6).value = "Task";
    wb.getWorksheet("Milestones")!.addRow(["M1", "Blueprint", null, null, null, null, null, null]);
    const p = parseTaskTemplate(wb);
    expect(p.tasks.filter((x) => x.kind === "TASK")).toHaveLength(1);
    expect(p.milestones).toHaveLength(1);
    expect(p.milestones[0].streamKey).toBeNull();
  });

  it("reads the Program and Resources sheets, sub-modules, leads by name and module milestones", async () => {
    const wb = await load(await buildTemplate());
    wb.getWorksheet("Tasks")!.spliceRows(2, 1);
    const pg = wb.getWorksheet("Program")!;
    pg.eachRow((r, i) => { if (i === 1) return; const f = String(r.getCell(1).value); if (f === "Contract Value") r.getCell(2).value = 1860000; if (f === "Payment Model") r.getCell(2).value = "One-Time"; if (f === "Customer") r.getCell(2).value = "EEP"; });
    wb.getWorksheet("Streams")!.addRows([["SAP Stabilisation", 40]]);
    wb.getWorksheet("Modules")!.addRows([["SAP Stabilisation", "", "Project System (PS)", null, "Harshal Sapkale / Ishaan Bhat", 164], ["SAP Stabilisation", "PSAPP", "PS App", "PS", null, null]]);
    wb.getWorksheet("Milestones")!.addRows([["M1", "Design", null, "PS", "04-May-26", "19-Feb-27", null, null]]);
    wb.getWorksheet("Resources")!.addRows([["Umar Aslam", "umar@x.com", "E-101", null, "MM Lead", "Employee", "Addis", null, 40, "PS", 50]]);
    const p = parseTaskTemplate(wb);
    expect(p.programInfo).toMatchObject({ contractValue: 1860000, "finance.paymentModel": "One-Time", customer: "EEP" });
    expect(p.modules[0]).toMatchObject({ code: "PS", leadName: "Harshal Sapkale", leadEmail: null, weightPct: 164 });
    expect(p.modules[1]).toMatchObject({ code: "PSAPP", parentCode: "PS" });
    expect(p.milestones[0]).toMatchObject({ moduleCode: "PS", streamKey: p.modules[0].streamKey });
    expect(p.milestones[0].start).toBe("2026-05-04");
    expect(p.resourceRows?.[0]).toMatchObject({ name: "Umar Aslam", employeeId: "E-101", weeklyHours: 40, moduleCode: "PS", pct: 50 });
  });
});
