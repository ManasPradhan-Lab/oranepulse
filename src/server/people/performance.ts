import "server-only";
// Resource performance profile for the last 13 weeks (auth note). Parts with no data yet (meetings, quality) are left out
// of the score and shown as "No Data"; the remaining weights are spread over the rest.
import { db } from "@/lib/db";
import { addDaysIso, disciplineScore, productivityScore, utcDate, weekday, workingDays, isoDay } from "@/lib/people";
import { todayIso } from "./context";
import { isOnTask } from "@/lib/assignees";
import type { Attendance, Holiday, LeaveRequest, Prisma, Task } from "@prisma/client";

export async function performanceOf(resourceId: string, userId: string | null, attendance = true) {
  return (await performanceMany([{ resourceId, userId, attendance }])).get(resourceId)!;
}

/** The same profile for many people at once (team roll-up): five queries in all, not five per person. */
export async function performanceMany(people: { resourceId: string; userId: string | null; attendance?: boolean }[]) {
  const today = todayIso();
  const from = addDaysIso(today, -91);
  const rids = people.map((p) => p.resourceId);
  const uids = people.map((p) => p.userId).filter((u): u is string => !!u);
  const [attAll, hols, leavesAll, sheetsAll, tasksAll] = await Promise.all([
    db.attendance.findMany({ where: { resourceId: { in: rids }, date: { gte: utcDate(from), lt: utcDate(today) } } }),
    db.holiday.findMany({ where: { date: { gte: utcDate(from), lt: utcDate(today) } } }),
    db.leaveRequest.findMany({ where: { resourceId: { in: rids }, createdAt: { gte: utcDate(from) }, type: "LEAVE", status: { in: ["APPROVED", "PENDING"] } } }),
    db.timesheet.findMany({ where: { resourceId: { in: rids }, weekStart: { gte: utcDate(from) } }, include: { lines: true, log: { where: { action: "SUBMIT" }, orderBy: { at: "asc" }, take: 1 } } }),
    uids.length
      ? db.task.findMany({
          where: { OR: [{ ownerId: { in: uids } }, { coOwnerId: { in: uids } }, { assignees: { some: { userId: { in: uids } } } }], kind: "TASK", plannedEnd: { gte: utcDate(from), lt: utcDate(today) } },
          include: { assignees: { select: { userId: true } } },
        })
      : Promise.resolve([]),
  ]);
  const out = new Map<string, Profile>();
  for (const p of people) {
    const att = attAll.filter((a) => a.resourceId === p.resourceId);
    const leaves = leavesAll.filter((l) => l.resourceId === p.resourceId);
    const sheets = sheetsAll.filter((s) => s.resourceId === p.resourceId);
    const tasks = p.userId ? tasksAll.filter((t) => isOnTask(t, p.userId!)) : [];
    out.set(p.resourceId, profile(from, today, p.attendance ?? true, att, hols, leaves, sheets, tasks));
  }
  return out;
}

type Profile = ReturnType<typeof profile>;
type Sheet = Prisma.TimesheetGetPayload<{ include: { lines: true; log: true } }>;
function profile(
  from: string, today: string, attendance: boolean,
  att: Attendance[], hols: Holiday[], leaves: LeaveRequest[], sheets: Sheet[], tasks: Task[],
) {
  const days = workingDays(from, addDaysIso(today, -1), new Set(hols.map((h) => isoDay(h.date))));
  const leaveDays = att.filter((a) => a.code === "L").length;
  const marked = !attendance ? null : days.length ? att.filter((a) => a.source !== "MANAGER").length / Math.max(1, days.length - leaveDays) : null;
  const tsOnTime = sheets.filter((s) => s.log[0]).length
    ? sheets.filter((s) => s.log[0] && s.log[0].at <= new Date(utcDate(addDaysIso(isoDay(s.weekStart), 7)).getTime() + 6.5 * 36e5)).length / sheets.filter((s) => s.log[0]).length : null;
  const leaveAhead = leaves.length ? leaves.filter((l) => l.from.getTime() - l.createdAt.getTime() >= 3 * 864e5).length / leaves.length : null;
  const done = tasks.filter((t) => t.status === "COMPLETE");
  const onTime = done.length ? done.filter((t) => t.actualEnd && t.plannedEnd && t.actualEnd <= t.plannedEnd).length / done.length : null;
  const throughput = tasks.length ? done.length / tasks.length : null;
  // Effort accuracy: timesheet hours booked on a task vs its planned effort (days x 8 h).
  const booked = new Map<string, number>();
  sheets.forEach((s) => s.lines.forEach((l) => l.taskId && booked.set(l.taskId, (booked.get(l.taskId) ?? 0) + l.hours.reduce((a, b) => a + b, 0))));
  const acc = done.filter((t) => t.effortDays && booked.has(t.id)).map((t) => 1 - Math.min(1, Math.abs(booked.get(t.id)! - t.effortDays! * 8) / (t.effortDays! * 8)));
  const effortAccuracy = acc.length ? acc.reduce((a, b) => a + b, 0) / acc.length : null;

  // Hours by place and week (from timesheets x attendance), weekday WFH pattern.
  const place = new Map(att.map((a) => [isoDay(a.date), a.code]));
  const weeks: { week: string; office: number; wfh: number }[] = [];
  let office = 0, wfh = 0;
  for (const s of sheets.sort((a, b) => a.weekStart.getTime() - b.weekStart.getTime())) {
    const w = { week: isoDay(s.weekStart), office: 0, wfh: 0 };
    for (let i = 0; i < 6; i++) {
      const h = s.lines.reduce((a, l) => a + (l.hours[i] ?? 0), 0);
      if (place.get(addDaysIso(w.week, i)) === "WFH") w.wfh += h; else w.office += h;
    }
    office += w.office; wfh += w.wfh; weeks.push(w);
  }
  const wfhByDay = [1, 2, 3, 4, 5].map((d) => att.filter((a) => a.code === "WFH" && weekday(isoDay(a.date)) === d).length);
  const leaveByType = leaves.filter((l) => l.status === "APPROVED").reduce<Record<string, number>>((m, l) => { const k = l.leaveType ?? "LEAVE"; m[k] = (m[k] ?? 0) + 1; return m; }, {});
  return {
    from, discipline: disciplineScore({ marked, meetings: null, updates: onTime, timesheet: tsOnTime, leaveAhead }),
    productivity: productivityScore({ onTime, effortAccuracy, throughput, quality: null }),
    parts: { marked, tsOnTime, leaveAhead, onTime, throughput, effortAccuracy },
    hours: { office, wfh, weeks }, wfhByDay, leaveByType, workingDays: days.length,
  };
}
