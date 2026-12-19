import "server-only";
// Builds the monthly Attendance Register for the signed-in user: scoped people, cells, totals, edit rights.
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/auth";
import {
  canChangeAttendance, cellCode, isAttCode, mainProgram, monthDays, totals, weekday, isWeekend, SELF_CODES, type CellCode, type Viewer, emailOf } from "@/lib/people";
import { asPerson, filterOptions, loadViewer, scopedPeople, settingsFor, todayIso, type PeopleFilter } from "./context";

const WD = ["S", "M", "T", "W", "T", "F", "S"];

export function parseMonth(m: string | undefined, today: string) {
  const ok = m && /^\d{4}-\d{2}$/.test(m) ? m : today.slice(0, 7);
  const [y, mo] = ok.split("-").map(Number);
  return { y, m: mo, key: ok };
}

export async function buildRegister(user: CurrentUser, month: string | undefined, f: PeopleFilter) {
  const v: Viewer = await loadViewer(user);
  const today = todayIso();
  const { y, m, key } = parseMonth(month, today);
  const isoDays = monthDays(y, m);
  const people = await scopedPeople(v, { ...f, attendanceOnly: true });
  const first = new Date(isoDays[0] + "T00:00:00Z"), last = new Date(isoDays[isoDays.length - 1] + "T00:00:00Z");
  const ids = people.map((p) => p.id);
  const [marks, hols, changes] = await Promise.all([
    db.attendance.findMany({ where: { resourceId: { in: ids }, date: { gte: first, lte: last } } }),
    db.holiday.findMany({ where: { date: { gte: first, lte: last } } }),
    db.attendanceChange.findMany({ where: { resourceId: { in: ids }, date: { gte: first, lte: last } }, orderBy: { at: "desc" }, take: 200 }),
  ]);
  const holiday = new Map(hols.map((h) => [h.date.toISOString().slice(0, 10), h.name]));
  const mark = new Map(marks.map((a) => [`${a.resourceId}|${a.date.toISOString().slice(0, 10)}`, a]));
  const byIds = [...new Set([...changes.map((c) => c.byId), ...marks.map((x) => x.markedById)].filter(Boolean) as string[])];
  const names = new Map((await db.user.findMany({ where: { id: { in: byIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const settings = await settingsFor([...new Set(people.flatMap((p) => p.allocations.map((a) => a.programId)))]);
  const days = isoDays.map((d) => ({ iso: d, d: Number(d.slice(8)), wd: WD[weekday(d)], weekend: isWeekend(d), today: d === today, holiday: holiday.get(d) }));

  const rows = people.map((p) => {
    const main = mainProgram(p.allocations);
    const unmarkedAbsent = main ? settings.get(main)?.unmarkedAbsent !== false : true;
    const mgr = canChangeAttendance(v, asPerson(p));
    const own = v.resourceId === p.id;
    const cells = isoDays.map((d) => {
      const a = mark.get(`${p.id}|${d}`);
      const code: CellCode = cellCode({ marked: a && isAttCode(a.code) ? a.code : null, holiday: holiday.has(d), date: d, today, unmarkedAbsent });
      return { code, changed: a?.source === "MANAGER", note: a ? `${a.source === "REQUEST" ? "From an approved request" : "Marked by " + (names.get(a.markedById ?? "") ?? "the person")}` : undefined };
    });
    const t = totals(cells.map((c) => c.code));
    const sub = [p.designation, ...p.allocations.map((a) => `${a.program.code}${a.module ? " " + a.module.code : ""}`), p.status !== "ACTIVE" ? p.status.replace("_", " ").toLowerCase() : ""].filter(Boolean).join(" · ");
    return {
      id: p.id, name: p.name, email: emailOf(p), sub, href: `/resources/${encodeURIComponent(p.id)}`, cells,
      edit: isoDays.map((d) => (holiday.has(d) || (isWeekend(d) && !mark.has(`${p.id}|${d}`)) ? "" : mgr ? "ALL" : own && d === today ? "SELF" : "")) as ("ALL" | "SELF" | "")[],
      t: { WFO: t.WFO, WFH: t.WFH, CS: t.CS, L: t.L, HL: t.HL, A: t.absent },
    };
  });
  const personName = new Map(people.map((p) => [p.id, p.name]));
  const log = changes.map((c) => ({ at: c.at, by: names.get(c.byId ?? "") ?? "", person: personName.get(c.resourceId) ?? c.resourceId, date: c.date, from: c.fromCode, to: c.toCode }));
  const filtered = Boolean(f.programId || f.streamId || f.moduleId || f.q);
  const programs = await filterOptions(filtered ? await scopedPeople(v, {}) : people);
  const progSettings = await settingsFor(programs.map((p) => p.id));
  return { v, today, month: key, y, m, days, rows, log, programs, progSettings, canEditAny: rows.some((r) => r.edit.some((e) => e === "ALL")), selfCodes: SELF_CODES };
}

/** Register as rows for CSV / clipboard (codes per day, then totals). */
export function registerTable(r: Awaited<ReturnType<typeof buildRegister>>) {
  const head = ["Staff", "Email", "Details", ...r.days.map((d) => `${d.d} ${d.wd}`), "WFO", "WFH", "CS", "L", "HL", "A"];
  const body = r.rows.map((x) => [x.name, x.email, x.sub, ...x.cells.map((c) => (c.code === "NM" ? "A" : c.code === "NO" ? "WFO" : c.code)), x.t.WFO, x.t.WFH, x.t.CS, x.t.L, x.t.HL, x.t.A]);
  return [head, ...body];
}
