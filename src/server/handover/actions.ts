"use server";
// Responsibility Handover actions: preview and run from the Handover screen, and the check behind the
// "Who is the replacement resource?" pop-up (status change, Inactive, delete). Rules: src/lib/handover.ts.
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { canHandOver, handoverRights, openWork, type HandoverItem } from "@/lib/handover";
import { applyHandover, findPerson, rightsForLeaving, loadReplacement, planHandover, replacementCandidates, summarize } from "./core";

const Key = z.object({ resourceId: z.string().nullish(), userId: z.string().nullish() });
const In = z.object({ from: Key, toResourceId: z.string().nullish(), programId: z.string().nullish() });

export type PopupCheck = {
  ok: boolean; message?: string; name?: string;
  candidates: { id: string; name: string; label: string }[];
  /** Open work in the user's reach, with no replacement picked yet (counts only). */
  open: number;
  groups: { programId: string | null; label: string; line: string }[];
  outside: { label: string; count: number }[];
  completedTasks: number;
};

/** For the pop-up: who could take over, and (once a replacement is picked) what moves to them. */
export async function replacementCheck(input: z.input<typeof In>): Promise<PopupCheck> {
  const user = await requireUser();
  const x = In.parse(input);
  const rights = rightsForLeaving(user);
  const from = await findPerson(x.from);
  const empty: PopupCheck = { ok: false, candidates: [], open: 0, groups: [], outside: [], completedTasks: 0 };
  if (!from) return { ...empty, message: "That person no longer exists." };
  const candidates = await replacementCandidates(from);
  // Count with a stand-in replacement when none is picked yet: the plan only needs one for program roles.
  const pick = x.toResourceId ? await loadReplacement(x.toResourceId, from) : null;
  if (pick?.error) return { ...empty, name: from.name, candidates, message: pick.error };
  const to = pick?.to ?? { resourceId: null, userId: "__none__", name: "the replacement" };
  const plan = await planHandover(from, to, rights);
  return {
    ok: true, name: from.name, candidates, open: openWork(plan.items), groups: summarize(plan),
    outside: plan.outside.map((o) => ({ label: o.label, count: o.count })), completedTasks: plan.completedTasks,
  };
}

export type ScreenPreview = { ok: boolean; message?: string; items: HandoverItem[]; outside: { label: string; count: number }[]; completedTasks: number; programs: Record<string, string>; from?: string; to?: string };

/** Handover screen: everything that would move, item by item. */
export async function previewHandover(input: z.input<typeof In>): Promise<ScreenPreview> {
  const user = await requireUser();
  const rights = handoverRights(user);
  const none: ScreenPreview = { ok: false, items: [], outside: [], completedTasks: 0, programs: {} };
  if (!canHandOver(rights)) return { ...none, message: "Only Admin, Portfolio Manager, or a program's Program or Delivery Manager can hand over." };
  const x = In.parse(input);
  if (x.programId && !rights.all && !rights.programs.includes(x.programId)) return { ...none, message: "You can hand over only in programs where you are Program or Delivery Manager." };
  if (!x.programId && !rights.all) return { ...none, message: "Pick one of your programs. All Programs is for Admin and Portfolio Manager." };
  const from = await findPerson(x.from);
  if (!from) return { ...none, message: "Pick who is handing over." };
  const { to, error } = await loadReplacement(x.toResourceId, from);
  if (!to) return { ...none, message: error };
  const plan = await planHandover(from, to, rights, x.programId);
  return { ok: true, items: plan.items, outside: plan.outside.map((o) => ({ label: o.label, count: o.count })), completedTasks: plan.completedTasks, programs: plan.programs, from: from.name, to: to.name };
}

/** Handover screen: move the items (rechecked now; unticked items stay). */
export async function runHandover(input: z.input<typeof In> & { exclude?: string[]; reason?: string }): Promise<{ ok: boolean; message: string }> {
  const user = await requireUser();
  const rights = handoverRights(user);
  if (!canHandOver(rights)) return { ok: false, message: "Only Admin, Portfolio Manager, or a program's Program or Delivery Manager can hand over." };
  const x = In.parse(input);
  if (x.programId ? !rights.all && !rights.programs.includes(x.programId) : !rights.all) return { ok: false, message: "You can't hand over in that scope." };
  const from = await findPerson(x.from);
  if (!from) return { ok: false, message: "Pick who is handing over." };
  const { to, error } = await loadReplacement(x.toResourceId, from);
  if (!to) return { ok: false, message: error! };
  const plan = await planHandover(from, to, rights, x.programId);
  if (!plan.items.length) return { ok: false, message: `${from.name} has nothing open to hand over here.` };
  const res = await applyHandover(plan, user.id, { exclude: (input.exclude ?? []).map(String), reason: String(input.reason ?? "").trim().slice(0, 300) || undefined, via: "Responsibility Handover" });
  revalidatePath("/handover");
  revalidatePath("/tasks");
  return { ok: true, message: `Handed over ${res.line} from ${from.name} to ${to.name}. Logged in each program's Project Log.` };
}
