import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canHandOver, handoverRights } from "@/lib/handover";
import { STAFF_STATUS, type StaffStatus } from "@/lib/people";
import { isPlaceholder } from "@/lib/personSync";
import { replacementCandidates } from "@/server/handover/core";
import { HandoverScreen } from "@/components/handover/HandoverScreen";
import "@/styles/handover.css";

export const metadata = { title: "Responsibility Handover · Orane Pulse" };

// Responsibility Handover (Manas 19 Dec): pick a person, pick who takes over, preview what moves, then hand over.
// Admin and Portfolio Manager: all programs. Program and Delivery Manager: their own programs only.
export default async function HandoverPage({ searchParams }: { searchParams: Promise<{ from?: string; p?: string }> }) {
  const sp = await searchParams;
  const user = await requireUser();
  const rights = handoverRights(user);
  if (!canHandOver(rights))
    return (
      <>
        <div className="crumbs">People › Responsibility Handover</div>
        <h1>Responsibility Handover</h1>
        <p className="muted">Only Admin, a Portfolio Manager, or a program&apos;s Program or Delivery Manager can hand over work. Ask one of them.</p>
      </>
    );
  const programs = await db.program.findMany({ where: rights.all ? { closedAt: null } : { closedAt: null, id: { in: rights.programs } }, orderBy: { number: "asc" }, select: { id: true, number: true, code: true, name: true } });
  const people = (await db.resource.findMany({ select: { id: true, name: true, designation: true, status: true }, orderBy: { name: "asc" } }))
    .filter((r) => !isPlaceholder(r.name))
    .map((r) => ({ id: r.id, label: [r.name, r.designation, r.status !== "ACTIVE" ? STAFF_STATUS[r.status as StaffStatus]?.label : null].filter(Boolean).join(" · ") }));
  const candidates = (await replacementCandidates(null)).map((c) => ({ id: c.id, label: c.label }));
  const focus = sp.p ?? user.focusProgramId ?? null;
  const startProgram = programs.some((p) => p.id === focus) ? focus : rights.all ? "" : programs[0]?.id ?? "";
  return (
    <>
      <div className="crumbs"><Link href="/resources">Resources</Link> › Responsibility Handover</div>
      <h1>Responsibility Handover</h1>
      <p className="muted small">
        Move one person&apos;s open work to another: tasks not yet complete (as owner, co-owner or assignee), module leads, open meeting actions,
        dependencies, tickets, risks, gaps and open items{rights.all ? ", and the people they manage" : ""}. Completed tasks stay in their name.
        The replacement also gets their program role where they have none. {rights.all ? "You can hand over across all programs." : "You can hand over within the programs where you are Program or Delivery Manager."}
      </p>
      <HandoverScreen people={people} candidates={candidates} programs={programs.map((p) => ({ id: p.id, label: `${p.number} · ${p.code} ${p.name}` }))}
        allPrograms={rights.all} startFrom={sp.from ?? ""} startProgram={startProgram ?? ""} />
    </>
  );
}
