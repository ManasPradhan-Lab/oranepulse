// A dropdown filled from a Masters list (Admin > Masters). Keeps a record's current value even if it was retired from the list.
import { withCurrent } from "@/lib/masters";

type P = Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "defaultValue"> & { options: string[]; current?: string | null; blank?: string };

export function MasterSelect({ options, current, blank = "–", ...rest }: P) {
  return (
    <select defaultValue={current ?? ""} {...rest}>
      {blank !== "" && <option value="">{blank}</option>}
      {withCurrent(options, current).map((o) => <option key={o} value={o}>{o}</option>)}
    </select>
  );
}
