// Late tasks of a program as CSV (Reports › Delay Analysis). Plan data: any role that may open Reports in the program.
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { roleIn } from "@/lib/permissions";
import { csvLine } from "@/lib/insight/csv";
import { daysBetween } from "@/lib/insight/finance";

const ALLOWED = ["CEO", "CFO", "ADMIN", "PORTFOLIO_MGR", "PROGRAM_MGR", "DELIVERY_MGR", "MODULE_LEAD"];

export async function GET(req: Request) {
  const user = await requireUser();
  const p = await db.program.findUnique({ where: { code: new URL(req.url).searchParams.get("p") ?? "" } });
  const r = p ? roleIn(user, p.id) : null;
  if (!p || !r || !ALLOWED.includes(r)) return new Response("Not allowed", { status: 403 });
  const asOf = p.reportDate ?? new Date();
  const T = await db.task.findMany({
    where: { kind: "TASK", status: { not: "COMPLETE" }, pctComplete: { lt: 1 }, plannedEnd: { lt: asOf }, module: { stream: { programId: p.id } } },
    include: { module: true }, orderBy: { plannedEnd: "asc" },
  });
  const rows = [["Ref", "Module", "Task", "Owner", "Planned End", "Days Late", "% Done"], ...T.map((t) => [t.ref, t.module.code, t.title, t.ownerName, formatDate(t.plannedEnd), daysBetween(t.plannedEnd!, asOf), Math.round(t.pctComplete * 100)])];
  return new Response("\uFEFF" + rows.map(csvLine).join("\r\n") + "\r\n", { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${p.number}-late-tasks.csv"` } });
}
