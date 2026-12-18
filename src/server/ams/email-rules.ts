// Ticket email notifications (shared note section 4, "TICKET EMAIL NOTIFICATIONS"). Defaults for the 13 events,
// recipient roles and template rendering. Pure; a program can override a rule (TicketEmailRule).
// Internal notes never email the customer. Subjects start "[<ticket number>]" so replies thread back.

export const RECIPIENT_ROLES = [
  "Requester", "Ticket CC List", "Assignee", "Escalation Level Contact", "Module Lead", "Delivery Manager", "Program Manager", "Customer Sponsor",
] as const;
export type RecipientRole = (typeof RECIPIENT_ROLES)[number];

export type EmailRule = { event: string; label: string; when: string; enabled: boolean; to: string[]; cc: string[]; subjectTpl: string; bodyTpl: string };

export const DEFAULT_RULES: EmailRule[] = [
  { event: "created", label: "Ticket Created", when: "A ticket is raised (portal, email, phone, in-app)", enabled: true, to: ["Requester"], cc: ["Ticket CC List"],
    subjectTpl: "[{id}] We have received your {type}: {subject}",
    bodyTpl: "Hello {requester},\n\nWe have logged your {type} as {id} ({priority}, {module}).\nFirst response due: {resp_due}\nResolution due: {res_due}\n\nReply to this email to add information. Keep [{id}] in the subject.\n\n{link}" },
  { event: "assigned", label: "Assigned", when: "The ticket is assigned or reassigned", enabled: true, to: ["Assignee"], cc: [],
    subjectTpl: "[{id}] Assigned to you · {priority} · {subject}",
    bodyTpl: "Hi {assignee},\n\n{id} is now yours. {priority}, {module}. Resolution due {res_due} ({left} left).\n\n{link}" },
  { event: "reply", label: "Agent Reply", when: "An agent posts a public reply (internal notes never email)", enabled: true, to: ["Requester"], cc: ["Ticket CC List"],
    subjectTpl: "[{id}] Update on your ticket: {subject}", bodyTpl: "Hello {requester},\n\n{message}\n\n{assignee}, Orane AMS\n{link}" },
  { event: "need_info", label: "Awaiting Customer", when: "Status moves to Awaiting Customer (SLA paused)", enabled: true, to: ["Requester"], cc: ["Ticket CC List"],
    subjectTpl: "[{id}] We need more information: {subject}",
    bodyTpl: "Hello {requester},\n\nWe need some information from you to continue with {id}. The SLA clock is paused until you reply.\n\n{message}\n\n{link}" },
  { event: "cust_reply", label: "Customer Replied", when: "The requester replies (in the portal or by email)", enabled: true, to: ["Assignee"], cc: [],
    subjectTpl: "[{id}] Customer replied: {subject}", bodyTpl: "{requester} replied on {id}.\n\n{message}\n\n{link}" },
  { event: "priority", label: "Priority Changed", when: "Priority is changed", enabled: true, to: ["Requester", "Assignee"], cc: ["Ticket CC List"],
    subjectTpl: "[{id}] Priority changed to {priority}", bodyTpl: "The priority of {id} is now {priority}. New resolution due: {res_due}.\n\n{link}" },
  { event: "sla_risk", label: "SLA at Risk", when: "75% of the resolution time is used", enabled: true, to: ["Assignee", "Module Lead"], cc: [],
    subjectTpl: "[{id}] SLA at risk ({pct}% used) · {subject}", bodyTpl: "{id} has used {pct}% of its resolution time. {left} left.\n\n{link}" },
  { event: "escalation", label: "Escalation L2 to L5", when: "The escalation matrix % for a level is reached", enabled: true, to: ["Escalation Level Contact"], cc: ["Assignee"],
    subjectTpl: "[{id}] Escalation {level}: {subject}", bodyTpl: "{id} is escalated to {level} at {pct}% of SLA. Assignee: {assignee}. Status: {status}.\n\n{link}" },
  { event: "breach", label: "SLA Breached", when: "100% of the resolution time is used", enabled: true, to: ["Assignee", "Delivery Manager"], cc: ["Program Manager"],
    subjectTpl: "[{id}] SLA breached: {subject}", bodyTpl: "{id} has breached its {priority} resolution SLA ({pct}% used).\n\n{link}" },
  { event: "resolved", label: "Resolved", when: "Status moves to Resolved (5-day reopen window)", enabled: true, to: ["Requester"], cc: ["Ticket CC List"],
    subjectTpl: "[{id}] Resolved: {subject}",
    bodyTpl: "Hello {requester},\n\n{id} is resolved.\n\n{message}\n\nIf the problem is still there, reply within 5 days and we will reopen it.\n\n{link}" },
  { event: "closed", label: "Closed", when: "Status moves to Closed", enabled: true, to: ["Requester"], cc: [],
    subjectTpl: "[{id}] Closed. How did we do?", bodyTpl: "Hello {requester},\n\n{id} is closed. Please rate our support: {link}" },
  { event: "retest", label: "Ready for Retest", when: "A UAT issue is fixed and ready for retest", enabled: true, to: ["Requester"], cc: ["Module Lead"],
    subjectTpl: "[{id}] Ready for retest: {subject}",
    bodyTpl: "Hello {requester},\n\nThe fix for {id} ({gap}) is in the quality system. Please retest and close it or send it back.\n\n{link}" },
  { event: "cr", label: "Converted to CR", when: "The ticket is converted to a change request", enabled: true, to: ["Requester"], cc: ["Ticket CC List", "Delivery Manager"],
    subjectTpl: "[{id}] Converted to change request {cr}",
    bodyTpl: "Hello {requester},\n\n{id} needs a change, not a fix. We have raised {cr}. The Change Board will assess the effort and send it for your approval.\n\n{link}" },
];
export const EVENT_LABEL = Object.fromEntries(DEFAULT_RULES.map((r) => [r.event, r.label]));
export const PLACEHOLDERS = ["id", "subject", "type", "priority", "module", "requester", "assignee", "status", "resp_due", "res_due", "left", "level", "pct", "gap", "cr", "message", "link"];

/** Fills {placeholders}; unknown ones are left as typed so a typo shows in the preview. */
export function render(tpl: string, vars: Record<string, string | number | null | undefined>): string {
  return tpl.replace(/\{([a-z_]+)\}/g, (m, k) => (k in vars ? String(vars[k] ?? "") : m));
}

/** Makes sure the subject threads: it must start with "[<ticket number>]". */
export function threadSubject(subject: string, ref: string): string {
  return subject.startsWith(`[${ref}]`) ? subject : `[${ref}] ${subject}`;
}

/** Finds the ticket number in an inbound subject such as "RE: [3001-INC-1042] ...". */
export function refInSubject(subject: string): string | null {
  return subject.match(/\[(\d{4}-(?:INC|SR|UAT)-\d{1,6})\]/i)?.[1]?.toUpperCase() ?? null;
}

/** Program rule rows override the defaults event by event. */
export function effectiveRules(overrides: Omit<EmailRule, "label" | "when">[]): EmailRule[] {
  return DEFAULT_RULES.map((d) => {
    const o = overrides.find((x) => x.event === d.event);
    return o ? { ...d, enabled: o.enabled, to: o.to, cc: o.cc, subjectTpl: o.subjectTpl, bodyTpl: o.bodyTpl } : d;
  });
}
