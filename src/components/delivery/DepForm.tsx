// Fields of a dependency (new and edit).
import type { Dependency } from "@prisma/client";
import { SIDES, SIDE_LABEL, depTitle } from "@/lib/delivery";
import { DateInput } from "@/components/DateInput";

export function DepFields({ d, members }: { d?: Dependency | null; members: { id: string; name: string }[] }) {
  return (
    <>
      <label className="wide">Waiting On<input name="description" defaultValue={d?.description ?? (d ? depTitle(d) : "")} required maxLength={1000} /></label>
      <label>Owner Side<select name="ownerSide" defaultValue={d?.ownerSide ?? "CUSTOMER"}>{SIDES.map((s) => <option key={s} value={s}>{SIDE_LABEL[s]}</option>)}</select></label>
      <label>Request Type<input name="requestType" defaultValue={d?.requestType ?? ""} maxLength={80} placeholder="Data, Sign-off, Access …" list="dep-types" /></label>
      <datalist id="dep-types"><option value="Sign-off / confirmation" /><option value="Data" /><option value="Access" /><option value="Decision" /><option value="Environment" /><option value="Information" /></datalist>
      <label>Stream<input name="stream" defaultValue={d?.stream ?? ""} maxLength={80} /></label>
      <label>Module<input name="module" defaultValue={d?.module ?? ""} maxLength={40} /></label>
      <label>Our Owner (Name)<input name="internalOwner" defaultValue={d?.internalOwner ?? ""} maxLength={120} /></label>
      <label>Our Owner (User)<select name="ownerId" defaultValue={d?.ownerId ?? ""}><option value="">–</option>{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
      <label>Customer Owner<input name="customerOwner" defaultValue={d?.customerOwner ?? ""} maxLength={120} /></label>
      <label>Linked Gaps<input name="gaps" defaultValue={d?.linkedGapCodes.join(", ") ?? ""} maxLength={500} placeholder="FG-PS-001, FG-PS-002" /></label>
      <span className="fld"><DateInput name="raisedOn" label="Raised On " defaultValue={d?.raisedOn} /></span>
      <span className="fld"><DateInput name="neededBy" label="Needed By " defaultValue={d?.neededBy} /></span>
      <label className="wide">Items Covered<textarea name="itemsCovered" rows={3} defaultValue={d?.itemsCovered ?? ""} maxLength={4000} /></label>
    </>
  );
}
