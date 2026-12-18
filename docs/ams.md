# AMS module (M3): tickets, SLA, escalation, ticket emails, Change Board

Screens: `/tickets` (All Tickets, UAT Issues, Assigned to Me), `/tickets/new`, `/tickets/<ref>`, `/tickets/setup`
(contracts, SLA policy, escalation matrix, held inbound mail), `/tickets/emails` (13 email rules per program),
`/change-board` (board and register), `/change-board/new`, `/change-board/<ref>`, `/change-board/rates`.

Code: rules are pure and unit-tested (`src/server/ams/sla.ts`, `tickets.ts`, `change-board.ts`, `email-rules.ts`, `csv.ts`);
server actions in `actions.ts`, `cr-actions.ts`, `admin-actions.ts`, `import-actions.ts`; email sending in `notify.ts`;
SLA sweep in `sweep.ts`. Seed: `prisma/seed-ams.ts`.

## SLA clock
- P1 runs 24x7, P2-P4 count business minutes (contract working days, hours, holidays, fixed UTC offset).
- Awaiting Customer pauses the clock; a customer reply (portal or email) restarts it.
- On Track < 75% of resolution time, At Risk 75-100%, Breached > 100%. Resolved/Ready for Retest stop the clock.
- Escalation: each level of the matrix is emailed once when its % is reached (defaults L2 50%, L3 80%, L4 100%, L5 150%).

## Email
- Without `SMTP_URL` emails are printed in the server log and shown as "Logged" on the ticket's Emails Sent tab.
- `APP_URL` is used for links in emails.
- SLA sweep: opening a ticket list runs it for the user's programs; for unattended alerts call
  `POST /api/ams/sweep` every 5 minutes with `Authorization: Bearer $CRON_SECRET`.
- Inbound mail: the mail provider's webhook posts `{from, to, subject, text}` to `POST /api/ams/inbound` with
  `Authorization: Bearer $INBOUND_MAIL_SECRET`. `[3001-INC-1042]` in the subject adds to that ticket; new mail to a
  contract mailbox from a program member raises a P3 ticket; unknown senders are held on the setup screen.

## Change Board
Draft > Impact Assessment > Internal Approval > Customer Approval > Contract Update (billable only) > In Delivery >
Customer Acceptance > Invoiced (billable only) > Closed; side exits Rejected, Deferred. Approval limits are a per-program
setting in the program's currency (Program Settings: `ams.crLimitDm`, `ams.crLimitPgm`, `ams.crLimitCpm`, `ams.crMarginFloor`;
empty = currency default); defaults per currency in `change-board.ts` (`DEFAULT_LIMITS`, `DEFAULT_MARGIN_FLOOR`). Recording the change order adds the price to the program's contract value
and the chosen milestone (and moves its due date by the schedule impact), and adds a delivery task to the module plan.
Acceptance raises an invoice number (billable) or draws the hours from the AMS reserved pool (reserved hours).

## For other modules
- Requirements (M2): call `openBlockingUatIssues(gapId)` from `src/server/ams/data.ts` before a Gap moves to SIGNED_OFF.
- Insight (M5): CR pipeline = stages in `PIPELINE`, live = `LIVE`; price from `totalsOf()` in `cr-data.ts`.
- Files (M2 storage.ts): ticket screenshots and attachments are not stored yet; add them once storage.ts lands.
