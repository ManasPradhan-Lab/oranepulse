// Morning brief wording (pure, tested).
export function briefTextPure(n: { overdue: number; today: number; meetings: number; waiting: number }) {
  const parts = [
    n.overdue && `${n.overdue} overdue`,
    n.today && `${n.today} due today`,
    n.meetings && `${n.meetings} ${n.meetings === 1 ? "meeting" : "meetings"}`,
    n.waiting && `${n.waiting} waiting on others`,
  ].filter(Boolean) as string[];
  return parts.length ? parts.join(" · ") : null;
}
