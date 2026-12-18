# Orane Pulse · Delivery Hub

One place to run SAP and digital programmes: programs, tasks and requirements (FRD/Gap), dependencies, meetings,
documents, AMS ticketing, P&L and a customer portal. Grid-first, so Excel and Smartsheet users feel at home.

Stack: Next.js (App Router) + TypeScript, PostgreSQL with Prisma, Docker. Runs on a Mac first, then Oracle Cloud.
Push alerts via Firebase Cloud Messaging. Phones use the installable web app (PWA), no native app.

## Run on the Mac

Option A, everything in Docker (needs Docker Desktop):

    cp .env.example .env            # then set AUTH_SECRET
    docker compose up --build
    docker compose exec web npx prisma db seed   # once, loads EEP sample data and 14 sample users

Option B, app on the Mac, only Postgres in Docker (fastest for development):

    cp .env.example .env
    docker compose up -d db
    npm install
    npx prisma migrate dev
    npx prisma db seed
    npm run dev

Open http://localhost:3000 and sign in as any sample user, e.g. `manas@pulse.local` (Program Manager),
`rajiv@pulse.local` (CEO) or `selam@pulse.local` (Customer Project Manager), with password `Pulse@2026`.

## Deploy to Oracle Cloud (later)

The `Dockerfile` builds one image. On OCI: push it to OCI Container Registry, run it on a Compute VM with Docker
(or Container Instances / OKE), point `DATABASE_URL` at OCI Database for PostgreSQL, set `COOKIE_SECURE=true`
and put it behind the OCI Load Balancer with https. Migrations run on start (`prisma migrate deploy`).

## Where things are

- `prisma/schema.prisma`: data model (mirrors the shared design note, section 4). Seed: `prisma/seed.ts` + `prisma/seed-data/`.
- `src/proxy.ts`: sign-in gate. `src/lib/permissions.ts`: role rules (money visible only to CEO, CFO, Admin, Portfolio and Program Manager).
- `src/lib/progress.ts`: progress and RAG (actual − expected; ≥ −5 pts green, ≥ −15 amber, else red).
- `src/lib/refs.ts`: reference numbers `<program no>-<CODE>-<seq>` (e.g. 2001-TSK-0042).
- `src/app/(app)`: screens. Ported so far: MyPulse (overdue), Programs, Program dashboard, Module task list, Task detail.
- The HTML prototype (`pulse-v1`) is the reference for the screens still to port.

## Conventions

Labels in Title Case, abbreviations in capitals (CPM, CFO, SLA, CR, FRD, UAT, P&L). Every tile and row drills down
to the record. Every import has a downloadable template. Permission checks run on the server for every query.
