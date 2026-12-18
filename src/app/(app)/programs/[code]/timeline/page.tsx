import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canView, roleIn } from "@/lib/permissions";
import { isoDate } from "@/lib/dates";
import { gridData } from "@/server/grid/data";
import { Timeline } from "@/components/grid/Timeline";

export const metadata = { title: "Timeline · Orane Pulse" };

export default async function TimelinePage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ module?: string; stream?: string }> }) {
  const { code } = await params;
  const sp = await searchParams;
  const user = await requireUser();
  const program = await db.program.findUnique({ where: { code: decodeURIComponent(code) } });
  if (!program) notFound();
  const role = roleIn(user, program.id);
  if (!role || !canView(role, "PLAN")) redirect(`/programs/${program.code}`);
  const data = await gridData(program.id);
  const mod = sp.module ? data.streams.flatMap((s) => s.modules).find((m) => m.code === sp.module || m.id === sp.module) : undefined;
  const streamOfMod = mod ? data.streams.find((s) => s.modules.some((m) => m.id === mod.id))?.id : undefined;
  return (
    <>
      <div className="crumbs"><Link href="/programs">Programs</Link> / <Link href={`/programs/${program.code}`}>{program.code}</Link> / Timeline</div>
      <div className="page-head"><h1>{program.number} · Timeline</h1><span className="muted small">Planned vs actual, from the Plan Grid. Click a module to open its tasks.</span></div>
      <Timeline code={program.code} rows={data.rows} streams={data.streams} milestones={data.milestones} asOf={isoDate(program.reportDate ?? new Date())}
        initialModule={mod?.id} initialStream={streamOfMod ?? sp.stream} />
    </>
  );
}
