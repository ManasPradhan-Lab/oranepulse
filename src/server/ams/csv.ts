// Small CSV reader and writer for AMS imports and their downloadable templates (Excel opens and saves CSV).
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((x) => x.trim() !== "")) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== "")) rows.push(row);
  return rows;
}

/** Rows as objects keyed by the header row (trimmed, case kept). */
export function csvObjects(text: string): Record<string, string>[] {
  const [head, ...rest] = parseCsv(text);
  if (!head) return [];
  const keys = head.map((h) => h.trim());
  return rest.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? "").trim()])));
}

const cell = (v: unknown) => {
  const s = v == null ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (rows: unknown[][]) => "\uFEFF" + rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";

/** Import templates: header row + one sample row each. */
export const TEMPLATES: Record<string, { file: string; head: string[]; sample: string[]; help: string }> = {
  tickets: {
    file: "ticket-import-template.csv",
    head: ["Program Code", "Type", "Priority", "Module Code", "Subject", "Description", "Requester Name", "Requester Email", "Channel", "Assignee Email", "Status", "Gap Code", "Raised On"],
    sample: ["EEP-AMS", "Incident", "P2", "MM", "GR posting fails for plant 1100", "Error M7 021 after transport", "Selam Bekele", "selam@pulse.local", "Phone", "umar@pulse.local", "New", "", "18/12/2026"],
    help: "Type: Incident, Service Request or UAT Issue. Priority P1 to P4. Channel: Portal, In-App, Email, Phone. Raised On: DD/MM/YYYY (optional).",
  },
  contracts: {
    file: "ams-contract-import-template.csv",
    head: ["Program Code", "Contract Name", "SLA Tier", "Model", "Reserved Per Month", "Carry Forward", "Overage Rate", "UTC Offset Minutes", "Day Start", "Day End", "Work Days", "Mailbox"],
    sample: ["EEP-AMS", "EEP AMS · Gold", "Gold", "Reserved Hours", "400", "36", "4200", "180", "09:00", "18:00", "Mon,Tue,Wed,Thu,Fri", "eep-ams@support.orane.example"],
    help: "Model: Reserved Hours or Ticket Pack. Work Days: comma-separated Mon..Sun. Contract Name identifies the contract (re-import updates it).",
  },
  sla: {
    file: "sla-policy-import-template.csv",
    head: ["Contract Name", "Priority", "First Response Minutes", "Resolution Minutes", "Clock"],
    sample: ["EEP AMS · Gold", "P1", "15", "240", "24x7"],
    help: "Clock: 24x7 or Business Hours.",
  },
  escalation: {
    file: "escalation-matrix-import-template.csv",
    head: ["Contract Name", "Level", "Contact", "Contact Role", "Trigger % of Resolution SLA", "Channels"],
    sample: ["EEP AMS · Gold", "L3", "Delivery Manager", "DELIVERY_MGR", "80", "Email + SMS"],
    help: "Level L1 to L5. Contact Role (optional): MODULE_LEAD, DELIVERY_MGR, PROGRAM_MGR, PORTFOLIO_MGR, CUST_SPONSOR...",
  },
  crs: {
    file: "change-request-import-template.csv",
    head: ["Program Code", "Module Code", "Title", "Reason", "Source", "Source Reference", "Requested By", "Billing", "Pricing", "Fixed Price", "Role", "Hours", "Schedule Impact Days"],
    sample: ["EEP", "MM", "Vendor evaluation scorecard", "Procurement asked after go-live", "Customer Request", "", "Selam Bekele", "Billable", "Time and Material", "", "SAP Functional Consultant", "40", "0"],
    help: "Imported CRs start in Impact Assessment. Role must exist in the rate card for the program's currency; the rates are taken from it.",
  },
  rates: {
    file: "rate-card-import-template.csv",
    head: ["Role", "Currency", "Cost Rate", "Bill Rate"],
    sample: ["SAP Functional Consultant", "USD", "45", "75"],
    help: "Rates per hour. Re-import updates a role's rates.",
  },
};
