import type { Risk } from "@prisma/client";
import { riskScores } from "@/lib/delivery";
import { DateInput } from "@/components/DateInput";

const L = ["1 Rare", "2 Unlikely", "3 Possible", "4 Likely", "5 Almost Certain"];
const I = ["1 Minor", "2 Moderate", "3 Significant", "4 Major", "5 Severe"];

export function RiskFields({ r }: { r?: Risk | null }) {
  const [l, i] = r ? riskScores(r) : [3, 3];
  return (
    <>
      <label className="wide">Risk<input name="title" defaultValue={r?.title ?? ""} required maxLength={500} /></label>
      <label>Area<input name="area" defaultValue={r?.area ?? ""} maxLength={80} /></label>
      <label>Module<input name="module" defaultValue={r?.module ?? ""} maxLength={40} /></label>
      <label>Likelihood<select name="likelihood" defaultValue={l}>{L.map((x, k) => <option key={k} value={k + 1}>{x}</option>)}</select></label>
      <label>Impact Score<select name="impactScore" defaultValue={i}>{I.map((x, k) => <option key={k} value={k + 1}>{x}</option>)}</select></label>
      <label>Owner<input name="ownerName" defaultValue={r?.ownerName ?? ""} maxLength={120} /></label>
      <span className="fld"><DateInput name="dueDate" label="Mitigation Due " defaultValue={r?.dueDate} /></span>
      <label>Status<select name="status" defaultValue={r?.status ?? "Open"}><option>Open</option><option>Mitigating</option><option>Closed</option></select></label>
      <label className="wide">Impact<textarea name="impact" rows={2} defaultValue={r?.impact ?? ""} maxLength={2000} /></label>
      <label className="wide">Mitigation<textarea name="mitigation" rows={2} defaultValue={r?.mitigation ?? ""} maxLength={2000} /></label>
    </>
  );
}
