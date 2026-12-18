# Orane Pulse · Delivery Hub

One place to run SAP and digital programmes: programs, tasks and requirements (FRD/Gap), dependencies, meetings,
documents, AMS ticketing, P&L and a customer portal. Grid-first, so Excel and Smartsheet users feel at home.

Stack: Next.js 16 (App Router) + TypeScript, PostgreSQL with Prisma 6, Docker. Runs on a Mac first, then Oracle Cloud.
Push alerts via Firebase Cloud Messaging. Phones use the installable web app (PWA), no native app.

## Run on the Mac

Option A, everything in Docker (needs Docker Desktop):

    cp .env.example .env            # then set AUTH_SECRET and VAULT_SERVER_KEY: openssl rand -hex 32 (each)
    docker compose up --build
    docker compose exec web npx prisma db seed   # once: EEP sample data and the sample users

Option B, app on the Mac, only Postgres in Docker (fastest for development):

    cp .env.example .env            # set AUTH_SECRET
    docker compose up -d db         # DB_PORT=5433 docker compose up -d db  if 5432 is taken (then change DATABASE_URL)
    npm install
    npx prisma migrate dev
    npx prisma db seed
    npm run dev

Open http://localhost:3000 and sign in with password `Pulse@2026`:

| Email | Role |
|---|---|
| `manas@pulse.local` | Program Manager (EEP, EEP AMS) |
| `priya@pulse.local` | Program Manager (FMCG S/4 Rollout) |
| `rajiv@pulse.local` · `neha@pulse.local` · `sanjay@pulse.local` | CEO · CFO · Admin |
| `vikram@pulse.local` · `arvind@pulse.local` | Portfolio Manager · Delivery Manager |
| `umar@pulse.local` · `kuldeep@pulse.local` | Module Lead (MM · Finance) |
| `shivam@pulse.local` · `rohan@pulse.local` | Engineer · Contractor |
| `deepa@pulse.local` · `ananya@pulse.local` | Head of HR · HR Executive |
| `abebe@pulse.local` · `selam@pulse.local` · `dawit@pulse.local` | Customer Sponsor · CPM · Customer Resource |

Without `SMTP_URL`, emails (sign-in codes, access decisions) are printed in the server log, so "Email Code" sign-in
works locally: read the code in the terminal.

Checks: `npm test` (unit), `npm run lint`, `npm run typecheck`, `npm run build`. CI runs all of them on every PR
against a real Postgres, plus migrate + seed and a check that the schema matches the migrations.

## Deploy to Oracle Cloud (later)

The `Dockerfile` builds one image. On OCI: push it to OCI Container Registry, run it on a Compute VM with Docker
(or Container Instances / OKE), point `DATABASE_URL` at OCI Database for PostgreSQL, set `COOKIE_SECURE=true`,
`SMTP_URL` (OCI Email Delivery works) and put it behind the OCI Load Balancer with https. Migrations run on start
(`prisma migrate deploy`). Nothing in the app is tied to one cloud.

## How the code is laid out

    prisma/schema.prisma        data model (mirrors notes/pms-design-system-and-data-model.md section 4)
    prisma/migrations/          one folder per change; never edit a merged migration, add a new one
    prisma/seed.ts              dev seed: EEP sample (seed-data/eep-sample.json) + EEP AMS + FMCG + sample users
    src/proxy.ts                sign-in gate for every route (Next 16's name for middleware)
    src/lib/                    shared, framework-light helpers used by every module
      permissions.ts            role matrix (areas x roles), program scope, who may grant which role, landing screen
      auth.ts                   requireUser(), requireProgramRole(), assertArea(), startSession()
      refs.ts                   reference numbers 2001-TSK-0042 (nextRef inside a transaction)
      dates.ts                  quick date entry: 1812 = 18 Dec this year (parseDateInput, formatDate)
      progress.ts               progress roll-up and RAG
      storage.ts                file storage for every module: putFile/getFile/deleteFile + signedUrl (UPLOAD_DIR now, S3 later)
      tabular.ts · csv.ts       spreadsheet import (.xlsx/.csv by header name) and Download Template builder
      delivery.ts               Gap lifecycle, dependency escalation, risk scoring (M2 rules)
      otp.ts · mail.ts · audit.ts · password.ts · session.ts · push.ts · db.ts
      notify.ts                 notify(userIds, alert): Notifications inbox row + Firebase push. Use it for every alert.
      secrets.ts                server-side AES-GCM for secrets the server must reveal (VAULT_SERVER_KEY)
      csv.ts                    CSV import/template helpers
    src/modules/registry.ts     sidebar: one entry per module, shown by permission area
    src/server/<module>/        server actions and queries of a module ("use server" files hold actions only)
    src/components/             shared UI: Shell, DateInput, AuthCard, Rag, Lozenge, Bar
    src/app/(app)/<route>/      signed-in screens; src/app/login, src/app/request-access are public
    tests/                      unit tests (vitest)

## Adding a module (for build threads porting from pulse-v1)

1. **Data**: add models to `prisma/schema.prisma`, then `npx prisma migrate dev --name <module>`. Commit the new
   migration folder. Numbered records get `ref String? @unique` and take it with `nextRef(tx, programId, "INC")`
   inside the same transaction that creates the row.
2. **Permissions**: pick the area from `AREAS` in `src/lib/permissions.ts` (add one only if the permission matrix
   in Admin needs a new row). Every query and action checks on the server: `requireUser()`, then
   `roleIn(user, programId)` and `canView / canEdit / canEditItem / canApprove`. Money fields only when
   `canSeeMoney(role)`. Never trust a role or program id sent from the browser.
3. **Server code** in `src/server/<module>/`: `actions.ts` ("use server", validate input with zod, audit sensitive
   changes with `audit()`), plain helpers in other files.
4. **Screens** in `src/app/(app)/<route>/`. Use `<DateInput>` for every date, `formatDate()` to show one,
   `Lozenge`, `Rag` and the CSS classes in `globals.css` (widget, tiles, table). Every tile and row links down to
   the record.
5. **Sidebar**: set `ready: true` on the module's entry in `src/modules/registry.ts` (or add one).
6. **Tests** in `tests/` for rules and calculations. Open a PR; CI must be green.

Two threads should not edit the same module folder at once. Shared files (`schema.prisma`, `permissions.ts`,
`registry.ts`, `globals.css`) take small, additive changes; mention them in the PR description.

## Rules that hold everywhere

- **One master task table per program.** A module "sheet" is a saved view (filter) over the program's tasks, never a
  separate table or copy (Manas, 18 Dec). `/programs/EEP/MM` is such a view. Same for milestone and meeting views:
  a task shown in several places is one row (`TaskLink`), so completing it anywhere completes it everywhere.
- **Reference numbers**: `<PROJECTNO>-<CODE>-<SEQ>`, e.g. 2001-TSK-0042, 3001-INC-1031, 2001-CR-018. The first digit
  of the project number is the engagement type (1 Product Development, 2 Digital Transformation, 3 AMS,
  4 Internal). Sequences per program and code, never reset, never reused.
- **Dates**: typing is DDMM (this year), DDMMYY, DD/MM, T (today) or +N days. Shown as `18 Dec 2026`.
- **Labels** in Title Case; abbreviations in capitals (CPM, CFO, SLA, CR, FRD, UAT, P&L).
- **Imports** always come with a downloadable template.
- **Permissions**: tasks are visible to every member of the program; Engineers, Contractors and Customer Resources
  change only tasks they own. Contracts, P&L, rates, compensation: CEO, CFO, Admin, Portfolio and Program Manager.

## Sign-in and access

- Password or emailed 6-digit code on one screen; codes are single use, 10 minutes, 5 tries. Password reset by
  code (min 10 characters with a number and a symbol) signs the person out everywhere else.
- 10 failed tries in 15 minutes locks that email for 15 minutes.
- **Request Access** (public form): the person types the program code, so the form never lists programs or
  customers. Program Managers approve up to Module Lead in their program; Portfolio Managers and Admin also grant
  Program and Delivery Manager; customer emails only get customer roles. Screen: Access Requests.
- Every sign-in, failed try, code sent, reset, access decision and task update is in `AuditLog`.

## Status

Ported: sign-in (password, email code, reset), Request Access + approvals, MyPulse (overdue), Programs, Program
dashboard, module view, task detail with editing. M6: Meetings (calendar rail, recurrence, Required/Optional invitees,
attendance, one-line actions that become tasks, .ics invite, minutes PDF), Vault (end-to-end encrypted personal logins,
shared service accounts with emailed-code reveal, Team Access Register with import, audit), Admin (users + import,
program roles, permission matrix, AI Assistant, system status, audit log), Notifications inbox + Firebase push, Ask Pulse
(`POST /api/ask`, keys server-side). Next, in this order: task grid (Excel-like), requirements
(FRD/Gap), dependencies, meetings, documents, AMS tickets + Change Board, resources + allocation, timesheets,
dashboards, ⌘K search, Firebase push. The HTML prototype in the project files (`pulse-v1`) is the reference.
