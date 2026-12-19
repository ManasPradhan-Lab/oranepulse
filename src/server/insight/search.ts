import "server-only";
// ⌘K search across everything the person may see (design note: "universal search, filtered by permission").
// Each group checks the area in the program's role; customers never get people or money hits.
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/auth";
import { programScope, roleIn, canView, canSeeMoney, isCustomer, type Area } from "@/lib/permissions";
import { href } from "@/lib/insight/links";
import { depTitle } from "@/lib/insight/reports";
import { tagHref } from "@/lib/tags";
import { tagCloud, tagScope } from "@/server/tags/data";

export type Hit = { title: string; sub: string; href: string };
export type Group = { group: string; hits: Hit[] };

const MONEY_WORDS = ["contract", "invoice", "billing", "margin", "p&l", "pnl", "rate", "cost", "budget", "revenue"];

export async function search(user: CurrentUser, raw: string): Promise<{ groups: Group[]; hiddenMoney: boolean }> {
  const q = raw.trim().slice(0, 80);
  if (q.length < 2) return { groups: [], hiddenMoney: false };
  const scope = programScope(user);
  const programs = await db.program.findMany({ where: scope === "ALL" ? {} : { id: { in: scope } }, select: { id: true, code: true, name: true, number: true } });
  const roleOf = new Map(programs.map((p) => [p.id, roleIn(user, p.id)]));
  const codeOf = new Map(programs.map((p) => [p.id, p.code]));
  const ids = (area: Area) => programs.filter((p) => { const r = roleOf.get(p.id); return r && canView(r, area); }).map((p) => p.id);
  const ci = { contains: q, mode: "insensitive" as const };
  // "TSK-42" or "42" style refs: match the end of the reference too.
  const refQ = q.toUpperCase().replace(/\s+/g, "");
  const planIds = ids("PLAN"), depIds = ids("DEPENDENCIES"), reqIds = ids("REQUIREMENTS");

  // Tags (Manas 19 Dec): "#sap" or "sap" finds the tag, and tasks and documents that carry a matching tag.
  const tq = q.replace(/^#+/, "").trim();
  const tagWhere = { some: { tag: { label: { contains: tq, mode: "insensitive" as const } } } };
  const ts = await tagScope(user);
  const [progs, tasks, ms, deps, risks, gaps, people, docs, cloud] = await Promise.all([
    Promise.resolve(programs.filter((p) => [p.code, p.name, String(p.number)].some((x) => x.toLowerCase().includes(q.toLowerCase())))),
    db.task.findMany({ where: { kind: "TASK", module: { stream: { programId: { in: planIds } } }, OR: [{ title: ci }, { ref: { contains: refQ, mode: "insensitive" } }, { ownerName: ci }, ...(tq ? [{ tags: tagWhere }] : [])] }, select: { id: true, ref: true, title: true, ownerName: true, module: { select: { code: true, stream: { select: { programId: true } } } } }, take: 8, orderBy: { sortOrder: "asc" } }),
    db.milestone.findMany({ where: { programId: { in: planIds }, OR: [{ name: ci }, { code: ci }, { ref: { contains: refQ, mode: "insensitive" } }] }, take: 5 }),
    db.dependency.findMany({ where: { programId: { in: depIds }, OR: [{ description: ci }, { itemsCovered: ci }, { module: ci }, { ref: { contains: refQ, mode: "insensitive" } }, { owner: ci }, { internalOwner: ci }, { customerOwner: ci }] }, take: 6 }),
    db.risk.findMany({ where: { programId: { in: planIds }, OR: [{ title: ci }, { ref: { contains: refQ, mode: "insensitive" } }] }, take: 5 }),
    db.gap.findMany({ where: { frd: { module: { stream: { programId: { in: reqIds } } } }, OR: [{ gapCode: ci }, { title: ci }] }, select: { id: true, gapCode: true, title: true, stage: true, frd: { select: { module: { select: { code: true, stream: { select: { programId: true } } } } } } }, take: 6 }),
    isCustomer(user.orgRole) ? Promise.resolve([]) : db.user.findMany({ where: { active: true, OR: [{ name: ci }, { email: ci }], ...(scope === "ALL" ? {} : { memberships: { some: { programId: { in: scope } } } }) }, select: { id: true, name: true, title: true }, take: 5 }),
    db.document.findMany({ where: { AND: [ts.doc, { OR: [{ title: ci }, { ref: { contains: refQ, mode: "insensitive" } }, ...(tq ? [{ tags: tagWhere }] : [])] }] }, select: { id: true, ref: true, title: true, programId: true, vault: true }, take: 6, orderBy: { updatedAt: "desc" } }),
    tq ? tagCloud(user, ts) : Promise.resolve([]),
  ]);
  const tagHits = cloud.filter((c) => c.label.toLowerCase().includes(tq.toLowerCase())).slice(0, 6);

  const groups: Group[] = [
    { group: "Programs", hits: progs.map((p) => ({ title: `${p.number} · ${p.name}`, sub: p.code, href: href.program(p.code) })) },
    { group: "Tasks", hits: tasks.map((t) => ({ title: `${t.ref ?? ""} · ${t.title}`, sub: `${codeOf.get(t.module.stream.programId)} ${t.module.code}${t.ownerName ? " · " + t.ownerName : ""}`, href: href.task(t.id) })) },
    { group: "Milestones", hits: ms.map((m) => ({ title: `${m.ref ?? m.code} · ${m.name}`, sub: codeOf.get(m.programId) ?? "", href: href.milestone(codeOf.get(m.programId)!, m.id) })) },
    { group: "Requirements", hits: gaps.map((g) => ({ title: `${g.gapCode} · ${g.title}`, sub: `${codeOf.get(g.frd.module.stream.programId)} ${g.frd.module.code} · ${g.stage.replace(/_/g, " ")}`, href: href.gap(codeOf.get(g.frd.module.stream.programId)!, g.id) })) },
    { group: "Dependencies", hits: deps.map((d) => ({ title: `${d.ref ?? ""} · ${depTitle(d)}`.slice(0, 140), sub: `${codeOf.get(d.programId)} · ${d.status}${d.ownerSide ? " · " + d.ownerSide : ""}`, href: href.dependency(codeOf.get(d.programId)!, d.id) })) },
    { group: "Risks", hits: risks.map((r) => ({ title: `${r.ref ?? ""} · ${r.title}`, sub: `${codeOf.get(r.programId)} · ${r.severity ?? ""} · ${r.status}`, href: href.risk(codeOf.get(r.programId)!, r.id) })) },
    { group: "Documents", hits: docs.map((d) => ({ title: `${d.ref ?? ""} · ${d.title}`, sub: `${codeOf.get(d.programId)} · ${d.vault === "FINANCIAL" ? "Financial Vault" : "Project Vault"}`, href: `/programs/${codeOf.get(d.programId)}/documents?doc=${d.id}` })) },
    { group: "Tags", hits: tagHits.map((c) => ({ title: `#${c.label}`, sub: `${c.tasks} task${c.tasks === 1 ? "" : "s"}, ${c.docs} document${c.docs === 1 ? "" : "s"}`, href: tagHref(c.label) })) },
    { group: "People", hits: people.map((u) => ({ title: u.name, sub: u.title ?? "", href: href.person(u.id, u.name) })) },
  ].filter((g) => g.hits.length);

  const anyMoney = [user.orgRole, ...user.memberships.map((m) => m.role)].some(canSeeMoney);
  const hiddenMoney = !anyMoney && MONEY_WORDS.some((w) => q.toLowerCase().includes(w));
  if (anyMoney && MONEY_WORDS.some((w) => q.toLowerCase().includes(w)))
    groups.push({ group: "Financials", hits: programs.filter((p) => { const r = roleOf.get(p.id); return r && canSeeMoney(r) && canView(r, "PNL"); }).map((p) => ({ title: `P&L · ${p.name}`, sub: "Contract value, billing, cost and margin", href: href.pnl(p.code) })) });
  return { groups, hiddenMoney };
}
