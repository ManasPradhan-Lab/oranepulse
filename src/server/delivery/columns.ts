// Import / template layouts of the delivery registers. Keys are what the import code reads; labels are the headers.
import type { Column } from "@/lib/tabular";

export const GAP_COLUMNS: Column[] = [
  { key: "gapCode", label: "Gap ID", required: true, note: "The customer's FRD code, e.g. FG-PS-001. An existing Gap ID is updated.", example: "FG-PS-001" },
  { key: "module", label: "Module", required: true, note: "Module code of the program, e.g. PS, MM, SEMS.", example: "PS" },
  { key: "frd", label: "FRD", note: "FRD reference, e.g. 2001-FRD-PS. Empty = the module's first FRD (created when missing).", example: "" },
  { key: "title", label: "Requirement", required: true, note: "What the customer asked for.", example: "Budget release workflow with two approval levels" },
  { key: "detail", label: "Detail", note: "Longer description (optional)." },
  { key: "stage", label: "Stage", note: "Not Started, In Development, Development Done, Unit Tested, Demo Done, In UAT, Signed Off, Documents Done.", example: "In Development" },
  { key: "owner", label: "Owner", note: "Who delivers it (name).", example: "Kuldeep Panchal" },
  { key: "type", label: "Gap Type", note: "e.g. Enhancement, Report, Interface, Workflow.", example: "Workflow" },
  { key: "priority", label: "Priority", note: "High, Medium or Low." },
  { key: "milestone", label: "Milestone", note: "Milestone code (M1) of the module's stream, or its reference (2001-MS-SAP-M1).", example: "M2" },
  { key: "due", label: "Due", note: "Date.", example: "31/01/2027" },
  { key: "deliveredBy", label: "Delivered By", note: "Internal, Customer or Contractor." },
  { key: "sourceStatus", label: "Source Status", note: "Status text as in the customer's register (kept as is)." },
  { key: "sourceDoc", label: "Source Document", note: "Where the Gap comes from (FRD name, workshop, email)." },
  { key: "area", label: "Area", note: "Process area, e.g. Asset Settlement." },
  { key: "asIs", label: "AS-IS", note: "How it works today." },
  { key: "toBe", label: "TO-BE", note: "How it must work." },
  { key: "resolution", label: "Resolution", note: "How the Gap is closed (config, development, workaround)." },
];

export const DEP_COLUMNS: Column[] = [
  { key: "ref", label: "Dependency ID", note: "Empty for a new one (it gets the next 2001-DEP number). An existing ID is updated.", example: "" },
  { key: "description", label: "Waiting On", required: true, note: "What the plan is waiting for.", example: "Vendor master extract for MM data migration" },
  { key: "side", label: "Owner Side", note: "Customer, Internal or Contractor (default Internal).", example: "Customer" },
  { key: "requestType", label: "Request Type", note: "e.g. Sign-off / confirmation, Data, Access, Decision.", example: "Data" },
  { key: "stream", label: "Stream", note: "Stream name (free text)." },
  { key: "module", label: "Module", note: "Module code.", example: "MM" },
  { key: "internalOwner", label: "Our Owner", note: "Orane owner (name).", example: "Umar Shehzad Aslam" },
  { key: "customerOwner", label: "Customer Owner", note: "Customer owner (name)." },
  { key: "gaps", label: "Linked Gaps", note: "Gap IDs separated by commas." },
  { key: "raisedOn", label: "Raised On", note: "Date.", example: "01/12/2026" },
  { key: "neededBy", label: "Needed By", note: "Date. Empty = raised + 14 days (estimated).", example: "15/12/2026" },
  { key: "status", label: "Status", note: "Open or Closed (default Open)." },
  { key: "log", label: "Update Log", note: "Free text history (kept as is)." },
];

export const RISK_COLUMNS: Column[] = [
  { key: "ref", label: "Risk ID", note: "Empty for a new one. An existing ID is updated." },
  { key: "title", label: "Risk", required: true, example: "Key user availability during UAT" },
  { key: "area", label: "Area" }, { key: "module", label: "Module", example: "PS" },
  { key: "severity", label: "Severity", note: "High, Medium or Low (or give Likelihood and Impact).", example: "High" },
  { key: "likelihood", label: "Likelihood", note: "1 (rare) to 5 (almost certain)." },
  { key: "impactScore", label: "Impact Score", note: "1 (minor) to 5 (severe)." },
  { key: "impact", label: "Impact", note: "What happens if it occurs." },
  { key: "mitigation", label: "Mitigation" }, { key: "owner", label: "Owner" },
  { key: "due", label: "Due", note: "Date the mitigation is due." },
  { key: "status", label: "Status", note: "Open, Mitigating or Closed (default Open)." },
];

export const DECISION_COLUMNS: Column[] = [
  { key: "ref", label: "ID", note: "Empty for a new one. An existing ID is updated." },
  { key: "kind", label: "Kind", note: "Open Item or Decision (default Open Item).", example: "Open Item" },
  { key: "title", label: "Item", required: true, example: "Confirm approval levels for PS budget release" },
  { key: "area", label: "Area" }, { key: "impact", label: "Impact" }, { key: "owner", label: "Owner" },
  { key: "neededBy", label: "Needed By", note: "A date, or text such as Before UAT.", example: "Before UAT" },
  { key: "gap", label: "Linked Gap", note: "Gap ID." },
  { key: "decision", label: "Decision", note: "What was decided (sets Status to Decided)." },
  { key: "decidedBy", label: "Decided By" }, { key: "decidedOn", label: "Decided On", note: "Date." },
  { key: "status", label: "Status", note: "Open, Decided or Closed." },
];

export const DELIVERABLE_COLUMNS: Column[] = [
  { key: "id", label: "Deliverable ID", note: "Empty for a new one. An existing ID is updated." },
  { key: "title", label: "Deliverable", required: true, example: "Gap analysis report" },
  { key: "milestone", label: "Milestone", note: "Milestone reference (2001-MS-SAP-M1) or code with Stream.", example: "2001-MS-SAP-M1" },
  { key: "stream", label: "Stream", note: "Stream name (used with a milestone code)." },
  { key: "owner", label: "Owner" }, { key: "due", label: "Due", note: "Date." },
  { key: "buildStatus", label: "Build Status", note: "Not Started, In Progress, Ready for Review, Delivered.", example: "In Progress" },
  { key: "planLink", label: "Plan Link", note: "Where it sits in the plan (text)." },
];

export const SCOPE_COLUMNS: Column[] = [
  { key: "id", label: "Scope ID", note: "Empty for a new one. An existing ID is updated." },
  { key: "module", label: "Module", required: true, example: "PS" },
  { key: "processArea", label: "Process Area", example: "Budgeting" }, { key: "processCode", label: "Process Code", example: "PS-02" },
  { key: "title", label: "Scope Item", required: true, example: "Budget planning and release" },
  { key: "detail", label: "Detail" }, { key: "type", label: "Type", note: "e.g. Standard, Standard + Config, Custom Development." },
  { key: "owner", label: "Owner" },
  { key: "source", label: "Source", note: "Contract or Add-in (default Contract)." },
  { key: "status", label: "Status", note: "Open or Closed." },
];

export const TEMPLATES: Record<string, { title: string; columns: Column[] }> = {
  gaps: { title: "Gaps", columns: GAP_COLUMNS },
  dependencies: { title: "Dependencies", columns: DEP_COLUMNS },
  risks: { title: "Risks", columns: RISK_COLUMNS },
  decisions: { title: "Open Items and Decisions", columns: DECISION_COLUMNS },
  deliverables: { title: "Deliverables", columns: DELIVERABLE_COLUMNS },
  scope: { title: "Scope", columns: SCOPE_COLUMNS },
};
