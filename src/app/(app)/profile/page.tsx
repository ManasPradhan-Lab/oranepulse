import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { ROLE_LABEL } from "@/lib/permissions";
import { photoUrl } from "@/lib/photo";
import { saveProfile, setTodayStatus } from "@/server/profile/actions";
import { ATT, SELF_CODES, utcDate } from "@/lib/people";
import { todayIso } from "@/server/people/context";
import { getOptions } from "@/server/masters/options";
import { MasterSelect } from "@/components/masters/MasterSelect";

export const metadata = { title: "My Profile · Orane Pulse" };
const initials = (n: string) => n.split(" ").filter(Boolean).map((p) => p[0]).slice(0, 2).join("").toUpperCase();

export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ u?: string; e?: string; ok?: string }> }) {
  const sp = await searchParams;
  const me = await requireUser();
  const admin = me.orgRole === "ADMIN";
  const id = sp.u && admin ? sp.u : me.id;
  const u = await db.user.findUnique({ where: { id }, include: { resource: true } });
  if (!u) notFound();
  const self = u.id === me.id;
  const src = photoUrl(u);
  const r = u.resource;
  const today = todayIso();
  const mark = r ? await db.attendance.findUnique({ where: { resourceId_date: { resourceId: r.id, date: utcDate(today) } } }) : null;
  const leaveToday = r ? await db.leaveRequest.findFirst({ where: { resourceId: r.id, status: "APPROVED", type: "LEAVE", from: { lte: utcDate(today) }, to: { gte: utcDate(today) } } }) : null;
  const locations = r ? await getOptions("location") : [];
  const LABEL: Record<string, string> = { WFO: "In Office", WFH: "Work From Home", CS: "Onsite (Client Site)" };
  return (
    <>
      <div className="crumbs">{self ? "My Profile" : <>Admin › Profile of {u.name}</>}</div>
      <h1>{self ? "My Profile" : u.name}</h1>
      {sp.e && <p className="err">{sp.e}</p>}
      {sp.ok && <p className="ok">{sp.ok}</p>}
      {r?.attendanceApplicable && (
        <section className="widget mp-form">
          <header>Today&apos;s Status <span className="wright small muted">{mark ? `Now: ${ATT[mark.code as keyof typeof ATT]?.label ?? mark.code}` : leaveToday ? "On leave today" : "Not marked yet"}</span></header>
          <div className="form-row">
            {SELF_CODES.map((c) => (
              <form key={c} action={setTodayStatus}>
                {!self && <input type="hidden" name="userId" value={u.id} />}
                <input type="hidden" name="code" value={c} />
                <button className={`btn mp-status${mark?.code === c ? " on" : ""}`} style={{ borderColor: ATT[c].bg }}><i style={{ background: ATT[c].bg }} />{LABEL[c]}</button>
              </form>
            ))}
            <Link className="btn mp-status" href="/attendance?tab=requests" style={{ borderColor: ATT.L.bg }}><i style={{ background: ATT.L.bg }} />Apply Leave</Link>
          </div>
          <p className="muted small">Marks today in the Attendance Register and shows in Team. Leave goes as a request to your Module Lead and Program Manager.</p>
        </section>
      )}
      <form action={saveProfile} className="widget rp-form mp-form">
        {!self && <input type="hidden" name="userId" value={u.id} />}
        <div className="mp-photo">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {src ? <img src={src} alt="" className="avatar mp-avatar" /> : <span className="avatar mp-avatar">{initials(u.name)}</span>}
          <div className="stack">
            <label>Photo <input type="file" name="photo" accept="image/png,image/jpeg,image/webp" /></label>
            <span className="muted small">PNG, JPG or WebP, under 2 MB. Shown in the top bar and on the resource page.</span>
            {src && <label><input type="checkbox" name="removePhoto" /> Remove my photo</label>}
          </div>
        </div>
        <h3>Contact</h3>
        <div className="grid2">
          <label>Name <input value={u.name} disabled /></label>
          <label>Role <input value={ROLE_LABEL[u.orgRole]} disabled /></label>
          <label>Email <input value={u.email} disabled /><span className="muted small" style={{ fontWeight: 400 }}>Your sign-in. Only Admin can change it, in Admin › Resource Contacts.</span></label>
          <label>Phone
            {u.resource ? <input name="phone" type="tel" defaultValue={u.resource.phone ?? ""} maxLength={40} placeholder="+91 98450 12345" />
              : <><input disabled placeholder="No resource record" /><span className="muted small" style={{ fontWeight: 400 }}>Ask HR to add you as a resource to store a phone.</span></>}
          </label>
        </div>
        {r && (
          <>
            <h3>Work</h3>
            <div className="grid2">
              <label>Location <MasterSelect name="location" options={locations} current={r.location} blank="Not set" /></label>
            </div>
          </>
        )}
        <div className="form-row rp-actions">
          <button className="btn primary">Save</button>
          {u.resource && <Link className="btn" href={`/resources/${encodeURIComponent(u.resource.id)}`}>Open Resource Page</Link>}
          <span className="muted small">Changes are logged.</span>
        </div>
      </form>
    </>
  );
}
