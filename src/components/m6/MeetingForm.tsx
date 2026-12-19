// Create / edit form for a meeting (title, date, time, duration, repeat, stream, category, modules, tags, location).
import { DateInput } from "@/components/DateInput";
import { WD, timeOf } from "@/server/meetings/recurrence";

export const CATS = { GEN: ["Town Hall", "All Hands", "Leadership", "Training", "Celebration", "Other"], PROGRAM: ["Scrum", "Review", "Customer", "Steering", "Workshop", "Internal"] };
const DUR = [15, 30, 45, 60, 90, 120, 180, 240];

type M = {
  id?: string; title?: string; category?: string; start?: Date; durationMin?: number; recurFreq?: string; recurEvery?: number; recurDays?: number[];
  recurUntil?: Date | null; location?: string | null; tags?: string[]; moduleCodes?: string[]; customer?: boolean; streamId?: string | null;
};
type P = {
  action: (f: FormData) => Promise<void>; m?: M; programId: string | null; modules: { code: string; name: string }[];
  streams: { id: string; name: string }[]; people?: { id: string; name: string }[]; submit: string; isCustomerUser?: boolean;
  /** From Admin > Masters (Meeting Categories); the built-in CATS when not given. */
  categories?: string[];
};

export function MeetingForm({ action, m = {}, programId, modules, streams, people, submit, categories }: P) {
  const base = categories ?? (programId ? CATS.PROGRAM : CATS.GEN);
  const cats = m.category && !base.includes(m.category) ? [...base, m.category] : base;
  const start = m.start ?? new Date(new Date().toISOString().slice(0, 10) + "T10:00:00Z");
  return (
    <form action={action} className="m6-form">
      {m.id && <input type="hidden" name="id" value={m.id} />}
      <input type="hidden" name="programId" value={programId ?? ""} />
      <label htmlFor="mt-title">Title</label>
      <input id="mt-title" name="title" required defaultValue={m.title} placeholder="e.g. MM Module Review · GR Issues" />
      <label>Date and Time</label>
      <div className="form-row">
        <DateInput name="date" defaultValue={start} required />
        <input type="time" name="time" defaultValue={timeOf(start)} required aria-label="Start time" />
        <select name="durationMin" defaultValue={m.durationMin ?? 30} aria-label="Duration">
          {DUR.map((d) => <option key={d} value={d}>{d < 60 ? `${d} min` : `${d / 60} h${d % 60 ? " 30" : ""}`}</option>)}
        </select>
      </div>
      <label>Repeat</label>
      <div className="form-row">
        <select name="recurFreq" defaultValue={m.recurFreq ?? "NONE"} aria-label="Repeat">
          <option value="NONE">Does Not Repeat</option><option value="DAILY">Daily</option><option value="WEEKDAYS">Every Weekday (Mon–Fri)</option>
          <option value="WEEKLY">Weekly (Pick Days)</option><option value="MONTHLY">Monthly</option>
        </select>
        <label className="small">Every <input type="number" name="recurEvery" min={1} max={12} defaultValue={m.recurEvery ?? 1} style={{ width: 52 }} /></label>
        <span className="m6-checks">
          {[1, 2, 3, 4, 5, 6, 0].map((d) => (
            <label key={d}><input type="checkbox" name="recurDays" value={d} defaultChecked={m.recurDays?.includes(d)} />{WD[d]}</label>
          ))}
        </span>
        <DateInput name="recurUntil" label="Until " defaultValue={m.recurUntil ?? null} />
      </div>
      <label htmlFor="mt-cat">Category</label>
      <div className="form-row">
        <select id="mt-cat" name="category" defaultValue={m.category ?? cats[cats.length - 1]}>{cats.map((c) => <option key={c}>{c}</option>)}</select>
        {programId && streams.length > 0 && (
          <select name="streamId" defaultValue={m.streamId ?? ""} aria-label="Stream">
            <option value="">All Streams</option>{streams.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}
        {programId && <label className="small"><input type="checkbox" name="customer" defaultChecked={m.customer} /> Customer Can See (Customer Meeting)</label>}
      </div>
      {modules.length > 0 && (<>
        <label>Modules</label>
        <div className="m6-checks">{modules.map((x) => <label key={x.code} title={x.name}><input type="checkbox" name="modules" value={x.code} defaultChecked={m.moduleCodes?.includes(x.code)} />{x.code}</label>)}</div>
      </>)}
      <label htmlFor="mt-loc">Location</label>
      <input id="mt-loc" name="location" defaultValue={m.location ?? "Teams"} />
      <label htmlFor="mt-tags">Tags</label>
      <input id="mt-tags" name="tags" defaultValue={m.tags?.join(", ")} placeholder="Comma separated, e.g. UAT, Defects" />
      {people && (<>
        <label htmlFor="mt-who">Invite</label>
        <select id="mt-who" name="attendees" multiple size={Math.min(8, people.length)}>{people.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
      </>)}
      <span />
      <div className="form-row"><button className="btn primary">{submit}</button><span className="muted small">Dates: type 1812 for 18 Dec. Hold Ctrl / ⌘ to pick several people.</span></div>
    </form>
  );
}
