import { requireUser } from "@/lib/auth";
import { isoDate } from "@/lib/dates";
import { STATUS_LABEL, type GridStatus } from "@/lib/grid";
import { taskList, WHEN } from "@/server/tasks/list";
import { taskSheet, xlsxResponse } from "@/server/export/taskSheet";

/** Excel of the Tasks page with the same filters (up to 20,000 rows). */
export async function GET(req: Request) {
  const user = await requireUser();
  const u = new URL(req.url).searchParams;
  const sp = { view: u.get("view") ?? undefined, program: u.get("program") ?? undefined, when: u.get("when") ?? undefined, q: u.get("q") ?? undefined, tag: u.get("tag") ?? undefined, take: "20000" };
  const { view, when, rows, total } = await taskList(user, sp, 20000);
  const cols = [
    { key: "ref", label: "Ref", width: 16 }, { key: "title", label: "Task", width: 60 }, { key: "program", label: "Program", width: 9 }, { key: "module", label: "Module", width: 9 },
    { key: "ms", label: "MS", width: 6 }, { key: "owner", label: "Owner", width: 28 }, { key: "plannedEnd", label: "Planned End", type: "date" as const },
    { key: "pct", label: "% Complete", type: "pct" as const, width: 11 }, { key: "status", label: "Status", width: 13 }, { key: "waiting", label: "Waiting On", type: "number" as const, width: 11 },
    { key: "tags", label: "Tags", width: 30 },
  ];
  const data = rows.map((t) => ({ values: {
    ref: t.ref, title: t.title, program: t.module.stream.program.number, module: t.module.code, ms: t.milestone?.code,
    owner: t.assignees.length > 1 ? t.assignees.map((a) => a.user.name).join(", ") : t.owner?.name ?? t.ownerName,
    plannedEnd: t.plannedEnd ? isoDate(t.plannedEnd) : null, pct: t.pctComplete, status: STATUS_LABEL[t.status as GridStatus], waiting: t._count.waitsOn || null,
    tags: t.tags.map((x) => x.tag.label).join(", ") || null,
  } }));
  const buf = await taskSheet(view === "mine" ? "My Tasks" : "All Tasks", cols, data,
    `${view === "mine" ? "My Tasks" : "All Tasks"} · ${WHEN[when]}${sp.program ? ` · ${sp.program}` : ""}${sp.q ? ` · "${sp.q}"` : ""}${sp.tag ? ` · #${sp.tag}` : ""} · ${rows.length} of ${total} tasks.`);
  return xlsxResponse(buf, `Orane-Pulse-${view === "mine" ? "My-Tasks" : "Tasks"}-${isoDate(new Date())}.xlsx`);
}
