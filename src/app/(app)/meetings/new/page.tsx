import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { MeetingForm } from "@/components/m6/MeetingForm";
import { canCreateMeeting } from "@/server/meetings/access";
import { inviteCandidates } from "@/server/meetings/queries";
import { railData } from "@/server/meetings/page-data";
import { createMeeting } from "@/server/meetings/actions";
import { getOptions } from "@/server/masters/options";

export const metadata = { title: "New Meeting · Orane Pulse" };

export default async function NewMeetingPage({ searchParams }: { searchParams: Promise<{ p?: string; e?: string }> }) {
  const { p, e } = await searchParams;
  const user = await requireUser();
  const { programs } = await railData(user, {});
  const choices = [...(canCreateMeeting(user, null) ? [{ id: "GEN", label: "General (Town Hall, All Hands)" }] : []),
    ...programs.filter((x) => canCreateMeeting(user, x.id)).map((x) => ({ id: x.id, label: `${x.number} · ${x.code} · ${x.name}` }))];
  if (!choices.length) redirect("/meetings");
  const chosen = choices.find((c) => c.id === p);
  const programId = chosen && chosen.id !== "GEN" ? chosen.id : null;
  const streams = programId ? await db.stream.findMany({ where: { programId }, include: { modules: true }, orderBy: { id: "asc" } }) : [];
  const modules = streams.flatMap((s) => s.modules.map((m) => ({ code: m.code, name: m.name })));
  const uniqModules = modules.filter((m, i) => modules.findIndex((x) => x.code === m.code) === i);
  return (
    <>
      <div className="crumbs"><Link href="/meetings">Meetings</Link> › New</div>
      <h1>New Meeting</h1>
      <section className="widget">
        <header>Where Does It Belong?</header>
        <div className="form-row">
          {choices.map((c) => <Link key={c.id} className={`btn${c.id === p ? " primary" : ""}`} href={`/meetings/new?p=${c.id}`}>{c.label}</Link>)}
        </div>
      </section>
      {chosen && (
        <section className="widget">
          <header>Details</header>
          {e && <p className="err">{e}</p>}
          <MeetingForm action={createMeeting} programId={programId} categories={await getOptions(programId ? "meetingProgram" : "meetingGeneral")} streams={streams} modules={uniqModules} people={(await inviteCandidates(programId)).filter((u) => u.id !== user.id)} submit="Create Meeting" />
        </section>
      )}
    </>
  );
}
