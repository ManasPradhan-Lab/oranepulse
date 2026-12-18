// CSV export of a program's billing plan or cost lines (money roles only), or of the late-task list (Reports).
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { csvLine, BILLING_HEADERS, COST_HEADERS } from "@/lib/insight/csv";
import { canViewPnl } from "@/server/insight/data";

export async function GET(req: Request) {
  const user = await requireUser();
  const sp = new URL(req.url).searchParams;
  const p = await db.program.findUnique({ where: { code: sp.get("p") ?? "" } });
  if (!p || !canViewPnl(user, p.id)) return new Response("Not allowed", { status: 403 });
  const kind = sp.get("kind");
  let rows: (string | number | null)[][];
  if (kind === "billing") {
    const ms = new Map((await db.milestone.findMany({ where: { programId: p.id } })).map((m) => [m.id, m.code]));
    const B = await db.billingEvent.findMany({ where: { programId: p.id }, orderBy: { due: "asc" } });
    rows = [BILLING_HEADERS, ...B.map((b) => [b.label, formatDate(b.due), Number(b.amount), b.status[0] + b.status.slice(1).toLowerCase(), b.milestoneId ? ms.get(b.milestoneId) ?? "" : "", b.invoiceNo, formatDate(b.invoicedOn), formatDate(b.paidOn)])];
  } else {
    const C = await db.costLine.findMany({ where: { programId: p.id }, orderBy: { month: "asc" } });
    rows = [COST_HEADERS, ...C.map((c) => [c.month.toISOString().slice(0, 7), c.category, c.label, Number(c.amount)])];
  }
  return new Response("\uFEFF" + rows.map(csvLine).join("\r\n") + "\r\n", { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${p.number}-${kind === "billing" ? "billing" : "costs"}.csv"` } });
}
