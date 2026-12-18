// Where a linked record lives, for "Linked to" links on documents and notes.
export function recordHref(code: string, type: string | null, id: string | null): string | null {
  if (!type || !id) return null;
  const e = encodeURIComponent(id);
  switch (type) {
    case "GAP": return `/programs/${code}/requirements/${e}`;
    case "FRD": return `/programs/${code}/requirements?frd=${e}`;
    case "DEPENDENCY": return `/programs/${code}/dependencies/${e}`;
    case "RISK": return `/programs/${code}/risks/${e}`;
    case "OPEN_ITEM": return `/programs/${code}/decisions/${e}`;
    case "DELIVERABLE": return `/programs/${code}/deliverables/${e}`;
    case "TASK": return `/tasks/${e}`;
    default: return null;
  }
}

export const DOC_KINDS = ["FRD", "SOLUTION", "SIGNOFF", "TRAINING", "EVIDENCE", "CONTRACT", "INVOICE", "MINUTES", "OTHER"] as const;
export const DOC_KIND_LABEL: Record<string, string> = {
  FRD: "FRD", SOLUTION: "Solution Document", SIGNOFF: "Customer Sign-off", TRAINING: "Training Document", EVIDENCE: "Evidence",
  CONTRACT: "Contract", INVOICE: "Invoice", MINUTES: "Meeting Minutes", OTHER: "Other",
};

export function fileSize(n: number) {
  return n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`;
}
