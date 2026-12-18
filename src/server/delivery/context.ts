import "server-only";
// Loads the program behind a /programs/<code>/... delivery page or action, with the user's role and rights.
import { notFound, redirect } from "next/navigation";
import { requireUser, type CurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canOpenProgram, roleIn, programScope } from "@/lib/permissions";
import { getSetting } from "@/lib/settings";
import { deliveryRights, type DeliveryRights, type DeliverySettings } from "./rights";

/** The program's delivery settings (Program Settings, src/lib/settings.ts keys "delivery.*"). */
export async function settingsOf(programId: string): Promise<DeliverySettings> {
  const [approversEditGaps, customersSeeRisks, hideInternalFolders, estimateLeadDays] = await Promise.all([
    getSetting(programId, "delivery.approversEditGaps"), getSetting(programId, "delivery.customersSeeRisks"),
    getSetting(programId, "delivery.hideInternalFolders"), getSetting(programId, "delivery.estimateLeadDays"),
  ]);
  return { approversEditGaps, customersSeeRisks, hideInternalFolders, estimateLeadDays };
}

export type Section = "requirements" | "dependencies" | "risks" | "decisions" | "deliverables" | "scope" | "documents" | "settings";

export const SECTION_LABEL: Record<Section, string> = {
  requirements: "Requirements", dependencies: "Dependencies", risks: "Risks", decisions: "Open Items and Decisions",
  deliverables: "Deliverables", scope: "Scope", documents: "Documents", settings: "Settings",
};

export function sectionVisible(r: DeliveryRights, s: Section) {
  return {
    requirements: r.req.view, dependencies: r.dep.view, risks: r.risk.view, decisions: r.decision.view,
    deliverables: r.deliverable.view, scope: r.scope.view, documents: r.docs.view || r.docs.finView, settings: r.manage,
  }[s];
}

/** For pages: 404 when the user cannot open the program or see the section. */
export async function programPage(code: string, section: Section) {
  const user = await requireUser();
  const program = await db.program.findUnique({ where: { code } });
  if (!program || !canOpenProgram(user, program.id)) notFound();
  const role = roleIn(user, program.id)!;
  const may = deliveryRights(role, await settingsOf(program.id));
  if (!sectionVisible(may, section)) notFound();
  return { user, program, role, may };
}

/** For server actions: throws instead of redirecting. */
export async function programAction(programId: string, user?: CurrentUser) {
  const u = user ?? (await requireUser());
  const role = canOpenProgram(u, programId) ? roleIn(u, programId) : null;
  if (!role) throw new Error("Not allowed");
  const program = await db.program.findUniqueOrThrow({ where: { id: programId } });
  return { user: u, program, role, may: deliveryRights(role, await settingsOf(programId)) };
}

/** /requirements, /dependencies ...: straight to the program when the user has one, else a picker list. */
export async function programsFor(section: Section) {
  const user = await requireUser();
  const scope = programScope(user);
  const programs = await db.program.findMany({
    where: scope === "ALL" ? {} : { id: { in: scope } }, orderBy: { number: "asc" },
    include: { customer: true },
  });
  const visible: typeof programs = [];
  for (const p of programs) {
    const r = roleIn(user, p.id);
    if (r && sectionVisible(deliveryRights(r, await settingsOf(p.id)), section)) visible.push(p);
  }
  if (visible.length === 1) redirect(`/programs/${visible[0].code}/${section}`);
  return { user, programs: visible };
}

/** Back to a page with a message (?e= error, ?ok= confirmation). Never trusts `path` from the browser. */
export function back(path: string, o: { e?: string; ok?: string }): never {
  const q = new URLSearchParams();
  if (o.e) q.set("e", o.e.slice(0, 200));
  if (o.ok) q.set("ok", o.ok.slice(0, 200));
  redirect(`${path}${path.includes("?") ? "&" : "?"}${q}`);
}
