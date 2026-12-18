// Top-bar tools mounted by the Shell: ⌘K search, ☆ favorite, Favorites + Quick Links menu, sticky notes, shortcuts.
import { Suspense } from "react";
import { db } from "@/lib/db";
import type { CurrentUser } from "@/lib/auth";
import { programScope, roleIn } from "@/lib/permissions";
import { CommandK } from "./CommandK";
import { FavStar, LinksMenu, type QL } from "./Favorites";
import { StickyNotes } from "./StickyNotes";
import { Shortcuts } from "./Shortcuts";
import { ScreenSearch } from "./ScreenSearch";

const LINK_EDITORS = ["ADMIN", "PROGRAM_MGR", "PORTFOLIO_MGR"];

export async function InsightTools({ user, readyHrefs }: { user: CurrentUser; readyHrefs: string[] }) {
  const scope = programScope(user);
  const [favs, links, notes, programs] = await Promise.all([
    db.favorite.findMany({ where: { userId: user.id }, orderBy: { label: "asc" } }),
    db.quickLink.findMany({ where: { OR: [{ userId: user.id }, { programId: scope === "ALL" ? { not: null } : { in: scope } }] }, include: { program: { select: { code: true } } }, orderBy: { label: "asc" } }),
    db.stickyNote.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 100 }),
    db.program.findMany({ where: scope === "ALL" ? {} : { id: { in: scope } }, select: { id: true, code: true }, orderBy: { number: "asc" } }),
  ]);
  const editable = programs.filter((p) => LINK_EDITORS.includes(roleIn(user, p.id) ?? ""));
  const ql: QL[] = links.map((l) => ({ id: l.id, label: l.label, url: l.url, programCode: l.program?.code, mine: l.userId === user.id, canRemove: l.userId === user.id || editable.some((p) => p.id === l.programId) }));
  return (
    <>
      <CommandK />
      <Suspense fallback={null}><FavStar favs={favs} /></Suspense>
      <LinksMenu favs={favs} links={ql} programs={editable} />
      <StickyNotes initial={notes.map((n) => ({ id: n.id, text: n.text, color: n.color, page: n.page, createdAt: n.createdAt.toISOString() }))} />
      <Shortcuts allowed={readyHrefs} />
      <ScreenSearch />
    </>
  );
}
