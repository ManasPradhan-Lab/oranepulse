// MyPulse task buckets (pulse-v1 work.js): Overdue, Due Today, Due This Week, In Progress, Later, Done.
import { utcDay, daysBetween } from "./finance";

export type Bucket = "OVERDUE" | "TODAY" | "WEEK" | "IN_PROGRESS" | "LATER" | "DONE";
export const BUCKETS: { id: Bucket; label: string; loz: string }[] = [
  { id: "OVERDUE", label: "Overdue", loz: "late" },
  { id: "TODAY", label: "Due Today", loz: "risk" },
  { id: "WEEK", label: "Due This Week", loz: "prog" },
  { id: "IN_PROGRESS", label: "In Progress", loz: "prog" },
  { id: "LATER", label: "Later", loz: "todo" },
];

export function bucket(t: { pctComplete: number; status: string; plannedEnd: Date | null }, today: Date): Bucket {
  if (t.status === "COMPLETE" || t.pctComplete >= 1) return "DONE";
  if (t.plannedEnd) {
    const d = daysBetween(utcDay(today), t.plannedEnd);
    if (d < 0) return "OVERDUE";
    if (d === 0) return "TODAY";
    if (d <= 7) return "WEEK";
  }
  return t.pctComplete > 0 || t.status === "IN_PROGRESS" ? "IN_PROGRESS" : "LATER";
}

export function greeting(now: Date) {
  const h = now.getHours();
  return h < 12 ? "Good Morning" : h < 17 ? "Good Afternoon" : "Good Evening";
}
