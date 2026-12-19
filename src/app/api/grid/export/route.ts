import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canView, roleIn } from "@/lib/permissions";
import { isoDate } from "@/lib/dates";
import { COLS, DEFAULT_HIDDEN, customCols, STATUS_LABEL, viewRows, type ViewFilter } from "@/lib/grid";
import { gridData } from "@/server/grid/data";
import { taskSheet, xlsxResponse, type SheetCol } from "@/server/export/taskSheet";

/** Excel of the Plan Grid exactly as the view shows it: same filters, sort and visible columns. ?cfg= is the view as JSON. */
export async function GET(req: Request) {
  const user = await requireUser();
  const u = new URL(req.url).searchParams;
  const program = await db.program.findUnique({ where: { code: u.get("program") ?? "" } });
  const role = program && roleIn(user, program.id);
  if (!program || !role || !canView(role, "PLAN")) return new Response("Not found", { status: 404 });
  let cfg: ViewFilter & { hidden?: string[] } = {};
  try { cfg = JSON.parse(u.get("cfg") ?? "{}"); } catch { /* the whole sheet */ }
  const data = await gridData(program.id);
  const asOf = isoDate(program.reportDate ?? new Date());
  const rows = viewRows(data.rows, cfg, asOf, user.name);
  const all = [...COLS, ...customCols(data.customFields)].filter((c) => !(cfg.hidden ?? DEFAULT_HIDDEN).includes(c.key as never));
  const cols: SheetCol[] = all.map((c) => ({
    key: c.key, label: c.label,
    type: ["plannedStart", "plannedEnd", "actualStart", "actualEnd"].includes(c.key) || c.type === "date" ? "date" : c.key === "pct" ? "pct" : c.type === "number" ? "number" : "text",
    width: c.key === "title" ? 70 : Math.round(c.width / 7),
  }));
  const out = rows.map((r) => ({
    section: r.kind === "SECTION", depth: cfg.sort ? 0 : r.depth + (r.kind === "TASK" && r.parentId ? 1 : 0),
    values: Object.fromEntries(all.map((c) => [c.key,
      c.key === "module" ? r.moduleCode : c.key === "pct" ? (r.kind === "TASK" ? r.pct : null) : c.key === "status" ? (r.kind === "TASK" ? STATUS_LABEL[r.status] : null) : (r[c.key as keyof typeof r] as string | null) ?? null])),
  }));
  const mod = data.streams.flatMap((s) => s.modules).find((m) => m.id === cfg.moduleId);
  const name = mod ? `${mod.code} Tasks` : "Plan Grid";
  const buf = await taskSheet(name, cols, out, `${program.number} · ${program.name} · ${name} · ${rows.length} rows as shown in the Plan Grid.`);
  return xlsxResponse(buf, `${program.number}-${name.replace(/\s+/g, "-")}-${isoDate(new Date())}.xlsx`);
}
