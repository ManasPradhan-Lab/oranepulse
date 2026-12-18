import type { Deliverable, Milestone, Stream } from "@prisma/client";
import { DateInput } from "@/components/DateInput";

export const BUILD_STATUSES = ["Not Started", "In Progress", "Ready for Review", "Delivered"];

export function DelFields({ d, milestones }: { d?: Deliverable | null; milestones: (Milestone & { stream: Stream | null })[] }) {
  const statuses = d?.buildStatus && !BUILD_STATUSES.includes(d.buildStatus) ? [d.buildStatus, ...BUILD_STATUSES] : BUILD_STATUSES;
  return (
    <>
      <label className="wide">Deliverable<input name="title" defaultValue={d?.title ?? ""} required maxLength={500} /></label>
      <label>Milestone<select name="milestoneId" defaultValue={d?.milestoneId ?? ""}><option value="">–</option>{milestones.map((m) => <option key={m.id} value={m.id}>{m.stream?.name ?? "Program"} · {m.code} {m.name}</option>)}</select></label>
      <label>Owner<input name="ownerName" defaultValue={d?.ownerName ?? ""} maxLength={120} /></label>
      <span className="fld"><DateInput name="due" label="Due " defaultValue={d?.due} /></span>
      <label>Build Status<select name="buildStatus" defaultValue={d?.buildStatus ?? "Not Started"}>{statuses.map((s) => <option key={s}>{s}</option>)}</select></label>
      <label className="wide">Plan Link<input name="planLink" defaultValue={d?.planLink ?? ""} maxLength={300} placeholder="Where it sits in the plan" /></label>
    </>
  );
}
