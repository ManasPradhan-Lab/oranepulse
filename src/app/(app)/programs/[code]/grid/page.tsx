import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canEdit, canImportPlan, canManageProgram, canView, ownOnly, roleIn } from "@/lib/permissions";
import { isoDate } from "@/lib/dates";
import { getSetting } from "@/lib/settings";
import { gridData } from "@/server/grid/data";
import { TaskGrid } from "@/components/grid/TaskGrid";
import type { ViewConfig } from "@/server/grid/actions";

export const metadata = { title: "Plan Grid · Orane Pulse" };

export default async function GridPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ module?: string; stream?: string }> }) {
  const { code } = await params;
  const sp = await searchParams;
  const user = await requireUser();
  const program = await db.program.findUnique({ where: { code: decodeURIComponent(code) } });
  if (!program) notFound();
  const role = roleIn(user, program.id);
  if (!role || !canView(role, "PLAN")) redirect(`/programs/${program.code}`);
  const [data, views, def, autoDefault] = await Promise.all([
    gridData(program.id),
    db.gridView.findMany({ where: { programId: program.id, OR: [{ shared: true }, { ownerId: user.id }] }, orderBy: [{ shared: "desc" }, { name: "asc" }] }),
    db.gridViewDefault.findUnique({ where: { userId_programId: { userId: user.id, programId: program.id } } }),
    getSetting(program.id, "tasks.autoCompleteDefault"),
  ]);
  // ?module=PS or ?stream=<id> links (from the program page) open that view of the one master sheet
  const mod = sp.module ? data.streams.flatMap((s) => s.modules).find((m) => m.code === sp.module || m.id === sp.module) : undefined;
  const defView = views.find((v) => v.id === def?.viewId);
  const initial: ViewConfig = mod ? { moduleId: mod.id } : sp.stream ? { streamId: sp.stream } : ((defView?.config as ViewConfig) ?? {});
  return (
    <>
      {/* one compact line instead of crumbs + a big heading (Manas 19 Dec: more room for the sheet) */}
      <h1 className="crumbs tg-crumbs" title="One master task sheet; module and stream sheets are views of it.">
        <Link href="/programs">Programs</Link> / <Link href={`/programs/${program.code}`}>{program.code}</Link> / <b>{program.number} · Plan Grid</b>
      </h1>
      <TaskGrid
        code={program.code} rows={data.rows} streams={data.streams} milestones={data.milestones} people={data.people}
        views={views.map((v) => ({ id: v.id, name: v.name, shared: v.shared, mine: v.ownerId === user.id, config: v.config as ViewConfig }))}
        defaultViewId={mod || sp.stream ? null : defView?.id ?? null} initial={initial}
        userName={user.name} userId={user.id}
        canStructure={canEdit(role, "PLAN")} canEditAll={canEdit(role, "PLAN") && !ownOnly(role, "PLAN")} canPublish={canManageProgram(role)} canImport={canImportPlan(role)}
        asOf={isoDate(program.reportDate ?? new Date())} autoDefault={autoDefault} customFields={data.customFields} frds={data.frds} gaps={data.gaps}
      />
    </>
  );
}
