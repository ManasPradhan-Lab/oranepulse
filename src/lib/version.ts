// App version and version history (Manas 18 Dec: first full build = 1.0.0). Semver: MAJOR.MINOR.PATCH.
// Every merged PR adds a line to the top entry (version "Unreleased"); the owner thread cuts the next version.
// package.json "version" must match the newest released entry (tests/version.test.ts checks it).
export type Release = { version: string; date: string; title: string; changes: string[] };

export const VERSIONS: Release[] = [
  {
    version: "Unreleased", date: "", title: "Next",
    changes: [
      "New Program no longer fails with a database error when its short code was once used by a program that has since been renamed (e.g. EEP renamed to EEPD, then a new EEP). Errors on New Program and Clone are now plain messages. Short Code is at most 4 characters for new or changed codes (existing longer codes such as FMCG-S4 keep working), the box is narrower, and it says while you type whether the code is already used.",
      "Sidebar counts: with one program picked in the top bar, each sidebar entry shows how many that program has (tasks, requirements, dependencies, risks, open items and decisions, deliverables, meetings, documents, tickets, change requests, resources, timesheets). No counts with All Programs.",
      "Program switcher follow-ups: the Tasks page drops its own program filter (and names the program) when one is picked in the top bar; the top bar stays on one line on narrower windows (the switcher and search shrink, the user name and ⌘K hint hide).",
      "Program Setup follows the order you set a program up in: Program, Financial, Documents, Streams, Modules, Milestones, Team, Roles, Settings and Plan, as tabs or as a wizard.",
      "Setup › Streams, Modules and Milestones are Excel-like grids: type in the cells, paste a block copied from Excel (with its heading row the columns are matched by name, so a table copied from the programme dashboard drops straight in), or import the same sheet from an .xlsx; check the rows and Save once. Modules can sit under another module (Parent Module Code); milestones can belong to the whole program, a stream or one module and have a planned start and end. Next to each row Pulse shows activity lines, % complete, expected %, variance, RAG, contribution and team from the plan, worked out the way the programme dashboard does, to cross-check; Milestones adds a combined progress table across streams.",
      "Setup › Documents: upload the contract, SOW or design documents into the program's vault (folder Program Setup).",
      "Master template: one Excel file to set up a program in one go, with Program (details and financials, including payment model and terms), Streams, Modules, Milestones, Team, Resources and Tasks sheets using the same columns as Program Setup. Download it on New Program and attach it when creating the program, or upload it on Import Plan. The upload opens a preview dialog that shows every change (Program fields, new and changed rows, new and existing people) with Approve at the top; nothing is saved before Approve. Program and financial fields need Program Manager rights or above (financials need P&L edit rights); existing people keep their details and only get this program's allocation. The whole-programme export carries the same sheets.",
      "Database: Module.parentId (sub-modules), Milestone.moduleId and Milestone.start (additive migration 20261219040000_setup_grid).",
      "Program Setup in tabs or as a wizard (switch at the top right): Master (name, code, customer, dates, currency, streams and modules), Financial, Team, Roles, Settings and Plan. New or unfinished programs open in the wizard, set-up ones in tabs.",
      "Setup › Financial: contract value, budget and target margin, and how the customer pays: Milestone-Wise (by milestone value or weight), One-Time Payment (at start, at go-live or on a date), Monthly Fixed Fee, Time and Material or a Custom Schedule, with advance %, retention % and payment terms in days (per-program settings). A preview shows the payment schedule; Create Billing Plan turns it into the P&L billing lines, replacing only lines still Planned. Payments can also be added by hand. All logged.",
      "Setup › Roles: who holds the key roles (Program Manager, Delivery Manager, Customer Sponsor, CPM), change a member's role, set every module's lead in one go, and what each role in the program can see and edit.",
      "Masters (sidebar, and Admin › Masters ↗): every dropdown list in one screen. Portfolios, Customers, Industries, Currencies, Locations, Resource Types, Designations, Timesheet Categories, Candidate Sources, Deliverable Build Statuses and Meeting Categories are edited like a spreadsheet: type in place, Add Row, Paste from Excel, reorder, untick Active to retire a value, then Save Changes. Renaming a value renames it on every record that uses it; a value still in use is kept as inactive, never deleted; values Pulse depends on (USD, Internal (Non-Billable), Not Started, Delivered) are locked. Engagement Types, Roles, Resources, Resource Contacts, Users and Rate Cards are linked from it. The forms that offer these lists (resource profile, HR, new program, program settings, timesheets, deliverables, meetings, rate card) now read them from Masters. Admin edits every list; a Portfolio Manager edits Portfolios and Customers; CEO and CFO view.",
      "Program switcher in the top bar, before the search box: pick one program and every screen (MyPulse, dashboards, P&L, reports, tasks, requirements, risks, tickets, meetings, people, timesheets, search and the status-bar log feed) shows that program's data only. All Programs shows everything as before. Remembered on the device; on a program's own page, switching moves to the same screen of the chosen program.",
      "Admin › Resource Contacts (Admin only): one grid of every resource and Pulse account to edit email and phone in place (Enter and arrows move, paste a column from Excel to fill down, unsaved cells marked), with filters for missing email, phone or password. Set Password gives a new password (or Generate one) and signs them out everywhere; for a resource with no login it creates the account. Reset removes the old password and emails a reset code. Passwords are never shown once set; every change goes to the Audit Log.",
      "Team pane (top bar Team button): each person's second line now shows their phone and email next to their role; tap to call or email. The name still opens their resource page. Email falls back to their sign-in email; phone comes from the resource Profile.",
      "Resource profile in tabs: Profile, Allocation, Staffing, Attendance and Leave, Timesheets, Performance, under a header with Employee ID, email, People Manager and an allocation bar. Edit Details sets name, Employee ID, email, phone, type, designation, location, joined date, weekly hours and (for roles that see money) salary; every change is logged. Allocation rows can be changed in place (module and %), with the 100% total limit enforced. The Resources import takes optional Employee ID, Weekly Hours and Phone columns.",
      "Import Plan › Download Whole Programme: one Excel file with every task and section plus the Streams, Modules, Milestones, Team and Custom Fields sheets, each row with its Pulse ID. Edit it (or add rows) and upload it as a Pulse Task Template: rows update by Pulse ID with no duplicates, and a Changes to Save preview lists every new and changed row, field by field, before anything is saved. Rows taken out of the file are left as they are.",
      "Task template re-imports no longer reset what the file doesn't carry: RAG thresholds, item type and lifecycle step of RICEFW objects, Gap details, and assignees of tasks whose owner didn't change. Changing a Team member's role needs the right to give both roles.",
      "Clone Program (Admin): from the program page, copy a program into a new one with the next free project number. Setup always comes along (streams, modules, milestones, settings, custom fields, lifecycles, escalation rules, shared views); the plan, team, owners and dates are choices, with dates moved to a new start, kept or cleared, and progress reset by default. Logged in the new program's Project Log.",
      "Task template: required columns are marked * (in red), and new optional master setup sheets (Streams, Modules, Milestones, Team) set up a program in one upload, even with no tasks. Downloaded from a program, they come filled with its current setup to edit and re-import.",
      "Test logins only work when Pulse is opened as localhost, even if the setting is left on.",
      "Program Settings › Program Details: rename a program and change its short code, portfolio, customer, dates and currency (logged). The project number and references never change.",
      "Test logins for local testing: with AUTH_TEST_LOGINS=true the sign-in page lists every user and signs in without a password. Off by default; never turn it on for a hosted copy.",
      "Sign-in: Remember Me keeps you signed in on that device for 30 days (AUTH_REMEMBER_DAYS; 0 hides it) and fills in your email next time; the browser's password manager can save the password. Signing out or a password reset still ends the session.",
    ],
  },
  {
    version: "1.2.0", date: "2026-12-18", title: "Dependencies, custom fields, Tasks page, Excel export and program setup",
    changes: [
      "Timeline: planned vs actual bars from the Plan Grid, rolled up by stream and module or task by task, with milestone diamonds, the report date line and Weeks, Months or Quarters zoom.",
      "Milestones page: due dates (DDMM) and weights per milestone; empty weights share what is left of 100% by value; changes go to the Project Log.",
      "Task dependencies (Asana-style): a task can wait on other tasks; with Auto on it completes itself once everything it waits on is complete and no customer dependency is open (also when that customer dependency is closed). Loops are refused. Program setting: New Dependencies Auto-Complete By Default.",
      "One task in many places: link a task into another module or milestone; it shows there in the grid as \"linked from\" and completing it anywhere completes it everywhere. Progress counts only in its home module and milestone.",
      "Task page rebuilt: why it's waiting first (blockers, customer dependencies, Late marks), what it holds up and where else it is shown, a compact Planned/Actual table, the rest under More Details.",
      "Plan Grid: right-click (or Shift+F10) for Open Task, Add Dependency, Holds Up and Link to Another Place; a Waiting chip on tasks with open blockers.",
      "Custom fields: up to 10 per program with their own labels and types (Text, Number, Date) under Program › Custom Fields; Plan Grid columns (new Columns menu to show or hide any column), task page, and the task import, where a column with the same label fills the field and the program's template carries them.",
      "Several people on one task: an owner like \"Umar / Sugandha\" assigns it to both; it stays one task, so one update updates it for all, and it shows on each person's MyPulse and timesheet.",
      "Paper White keeps the Orane logo in colour; progress bars and status tags use clay tones.",
      "Tasks page: My Tasks and All Tasks across your programs with program, Open/Late/This Week/Waiting/Done filters and search; each opens the task page.",
      "Export to Excel from the Tasks page and from the Plan Grid: the rows and columns of the current view (filters, sort, hidden columns, custom fields) with frozen headers, filters, dates, outline levels and an About sheet.",
      "Program setup: after New Program a five-step setup (Streams and Modules, Milestones, Team, Settings and Custom Fields, Plan) shows what is done and lets you add or remove empty items; reopen it from the program's Setup button.",
      "Admin › Numbering: rename or add engagement types (the first digit of the project number) and see the next reference number of every record type per program; a number can only be moved forward, never reused.",
      "Paper White now follows the paper look of Manas's Nivi app with Kindle-style Literata type: warm grained paper, near-black ink, hairline rules, 4px corners.",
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
