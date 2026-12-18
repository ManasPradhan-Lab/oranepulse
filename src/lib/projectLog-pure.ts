// Pure helpers of the Project Log (no database), shared by src/lib/projectLog.ts and tests.

export type LogKind = "CREATE" | "UPDATE" | "DELETE";

/** Not changes, so never in the Project Log (they stay in the security audit). */
const NOT_A_CHANGE = /(SIGN_IN|OTP|REVEAL|DOWNLOADED|INVITE_SENT|_SENT$|_FAILED$|^AI_|PASSWORD)/;

export function kindOf(action: string): LogKind | null {
  const a = action.toUpperCase().replace(/\./g, "_");
  if (NOT_A_CHANGE.test(a)) return null;
  if (/(DELETED|REMOVED|_DELETE$|CANCELLED)/.test(a)) return "DELETE";
  if (/(CREATED|_CREATE$|RAISED|ADDED|UPLOADED|IMPORTED|COMMITTED|RECORDED)/.test(a)) return "CREATE";
  return "UPDATE";
}

/** "TICKET_TO_CR" -> "ticket to CR"; used when the caller gives no summary. */
export function humanize(action: string) {
  const ABBR = new Set(["CR", "UAT", "SLA", "FRD", "AMS", "REQ", "PDF"]);
  return action.replace(/\./g, "_").split("_").filter(Boolean).map((w) => (ABBR.has(w.toUpperCase()) ? w.toUpperCase() : w.toLowerCase())).join(" ");
}
