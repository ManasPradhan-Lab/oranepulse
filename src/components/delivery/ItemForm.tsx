import type { OpenItem } from "@prisma/client";
import { DateInput } from "@/components/DateInput";

export function ItemFields({ o }: { o?: OpenItem | null }) {
  return (
    <>
      <label>Kind<select name="kind" defaultValue={o?.kind ?? "OPEN_ITEM"}><option value="OPEN_ITEM">Open Item</option><option value="DECISION">Decision</option></select></label>
      <label className="wide">Item<input name="title" defaultValue={o?.title ?? ""} required maxLength={500} /></label>
      <label>Area<input name="area" defaultValue={o?.area ?? ""} maxLength={80} /></label>
      <label>Owner<input name="owner" defaultValue={o?.owner ?? ""} maxLength={120} /></label>
      <label>Needed By (Text)<input name="neededBy" defaultValue={o?.neededBy ?? ""} maxLength={80} placeholder="Before UAT" /></label>
      <span className="fld"><DateInput name="dueDate" label="Needed By (Date) " defaultValue={o?.dueDate} /></span>
      <label>Linked Gap<input name="linkedGapCode" defaultValue={o?.linkedGapCode ?? ""} maxLength={40} placeholder="FG-PS-001" /></label>
      <label>Status<select name="status" defaultValue={o?.status ?? "Open"}><option>Open</option><option>Decided</option><option>Closed</option></select></label>
      <label className="wide">Impact<textarea name="impact" rows={2} defaultValue={o?.impact ?? ""} maxLength={2000} /></label>
    </>
  );
}
