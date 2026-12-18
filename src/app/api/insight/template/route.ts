// Downloadable import templates (every import offers one). Example rows show the accepted formats.
import { requireUser } from "@/lib/auth";
import { csvLine, BILLING_HEADERS, COST_HEADERS } from "@/lib/insight/csv";

export async function GET(req: Request) {
  await requireUser();
  const kind = new URL(req.url).searchParams.get("kind");
  const rows = kind === "billing"
    ? [BILLING_HEADERS, ["SAP M1 Gap Analysis and Stabilisation", "19/02/2027", "450000", "Planned", "M1", "", "", ""], ["Mobilisation advance", "15/10/2026", "300000", "Paid", "", "INV-2026-014", "15/10/2026", "02/11/2026"]]
    : [COST_HEADERS, ["Nov 2026", "LABOUR", "Delivery team", "182000"], ["2026-11", "TRAVEL", "Addis Ababa workshop", "9400"]];
  const body = "\uFEFF" + rows.map(csvLine).join("\r\n") + "\r\n";
  return new Response(body, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="pulse-${kind === "billing" ? "billing-plan" : "cost-lines"}-template.csv"` } });
}
