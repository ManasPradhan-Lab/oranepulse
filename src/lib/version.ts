// App version and version history (Manas 18 Dec: first full build = 1.0.0). Semver: MAJOR.MINOR.PATCH.
// Every merged PR adds a line to the top entry (version "Unreleased"); the owner thread cuts the next version.
// package.json "version" must match the newest released entry (tests/version.test.ts checks it).
export type Release = { version: string; date: string; title: string; changes: string[] };

export const VERSIONS: Release[] = [
  {
    version: "Unreleased", date: "", title: "Next",
    changes: [
      "Timeline: planned vs actual bars from the Plan Grid, rolled up by stream and module or task by task, with milestone diamonds, the report date line and Weeks, Months or Quarters zoom.",
      "Milestones page: due dates (DDMM) and weights per milestone; empty weights share what is left of 100% by value; changes go to the Project Log.",
    ],
  },
  {
    version: "1.1.0", date: "2026-12-18", title: "Plan Grid and per-program settings",
    changes: [
      "Plan Grid: the program's master task sheet with module and stream views, saved views (private or shared), Excel-style editing, paste from Excel, fill down, add rows and sections, indent, sort and a milestone progress strip.",
      "Change Board approval limits are per-program settings in the program's currency (Program Settings > Change Board).",
      "People settings per program (Program Settings and Attendance > Settings): what \"Project\" means in attendance filters, whether a past unmarked day counts as Absent or Office, whether a Delivery Manager may change attendance and decide leave.",
      "Timesheet steps, allocations, releases and resource requests show in the Project Log.",
      "Meetings: time zone per program (Local Office Time by default) used in invites and minutes; meeting actions become tasks for their owner even without a module (Manas), with Only With a Module and Never as options; settings live in Program Settings.",
      "Admin > Settings: personal vault unlock (Passphrase, or Passphrase + Emailed Code) and the time zone of General meetings.",
      "Delivery settings per program: whether Program Managers edit Gaps, whether customers see risks, whether Internal folders are hidden, and the days assumed when a dependency has no Needed By date.",
      "P&L: employee overhead per FTE and company overhead (% or fixed per month) added to cost and margin; standard values until changed.",
      "Program Settings › Finance: earned value method, forecast cost method, overheads on or off, overhead rates and forecast window per program.",
      "MyPulse lists your open General meeting (town hall) actions that are not tasks yet.",
      "Dashboards, P&L and reports follow the Paper White theme; dependency, risk and requirement links open the record.",
    ],
  },
  {
    version: "1.0.0", date: "2026-12-18", title: "First live build",
    changes: [
      "Sign-in with password or email code, password reset, Request Access with approvals, permission matrix per program role.",
      "Programs with project numbers by engagement type, New Program form, program drill-down to the task record.",
      "Import Plan: EEP programme workbook or the Pulse task template, with preview, data checks and one-step confirm; re-import safe.",
      "Delivery records: requirements (FRDs and gaps), dependencies, risks, decisions, deliverables, scope and documents.",
      "AMS: tickets with SLA clock and escalation, ticket emails, AMS contracts and the Change Board.",
      "People: attendance register, leave and WFH, Team pane, timesheets and HR.",
      "Insight: MyPulse, role dashboards, P&L, reports, Cmd K global search and / screen search, favorites and sticky notes.",
      "Meetings, credential vault, Admin, notifications with Firebase push, Ask Pulse assistant.",
      "Project Log of every creation, change and deletion with a live 7-day feed in the status bar; per-program Settings.",
      "Paper White (e-ink) theme and a foldable sidebar.",
    ],
  },
];

export const APP_VERSION = VERSIONS.find((v) => v.version !== "Unreleased")?.version ?? "0.0.0";
