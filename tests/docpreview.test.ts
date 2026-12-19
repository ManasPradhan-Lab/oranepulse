import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import ExcelJS from "exceljs";
import { previewHtml, previewKind } from "../src/server/delivery/docpreview";

describe("document preview", () => {
  it("picks the viewer by file type", () => {
    expect(previewKind("a.pdf", "application/pdf")).toBe("pdf");
    expect(previewKind("a.png", "image/png")).toBe("image");
    expect(previewKind("Plan.XLSX", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")).toBe("html");
    expect(previewKind("a.docx", "x")).toBe("html");
    expect(previewKind("a.pptx", "x")).toBe("none");
    expect(previewKind("a.zip", "application/zip")).toBe("none");
  });

  it("escapes CSV and text so nothing in a file becomes markup", async () => {
    const html = await previewHtml("a.csv", Buffer.from('Name,Note\n"Bob, Jr",<script>alert(1)</script>\n'), "");
    expect(html).toContain("<th>Name</th>");
    expect(html).toContain("<td>Bob, Jr</td>");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(await previewHtml("a.txt", Buffer.from("<b>x</b>"), "")).toContain("&lt;b&gt;x&lt;/b&gt;");
  });

  it("shows each visible Excel sheet as a table", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Plan");
    ws.addRow(["Task", "Due"]);
    ws.addRow(["Blueprint", new Date("2027-01-15T00:00:00Z")]);
    wb.addWorksheet("Hidden", { state: "hidden" }).addRow(["secret"]);
    const html = await previewHtml("p.xlsx", Buffer.from(await wb.xlsx.writeBuffer()), "");
    expect(html).toContain("<h2>Plan</h2>");
    expect(html).toContain("<td>2027-01-15</td>");
    expect(html).not.toContain("secret");
  });

  it("says so when a file can't be read", async () => {
    expect(await previewHtml("bad.docx", Buffer.from("not a zip"), "")).toContain("could not be read");
  });
});
