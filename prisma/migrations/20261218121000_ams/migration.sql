-- CreateEnum
CREATE TYPE "TicketType" AS ENUM ('INCIDENT', 'SR', 'UAT_ISSUE');

-- CreateTable
CREATE TABLE "AmsContract" (
    "id" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slaTier" TEXT NOT NULL DEFAULT 'Gold',
    "model" TEXT NOT NULL DEFAULT 'RESERVED_HOURS',
    "reservedPerMonth" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "carryForward" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "overageRate" DECIMAL(12,2),
    "utcOffsetMin" INTEGER NOT NULL DEFAULT 180,
    "dayStart" TEXT NOT NULL DEFAULT '09:00',
    "dayEnd" TEXT NOT NULL DEFAULT '18:00',
    "workDays" INTEGER[] DEFAULT ARRAY[1, 2, 3, 4, 5]::INTEGER[],
    "holidays" DATE[],
    "mailbox" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "AmsContract_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SlaPolicy" (
    "id" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "priority" TEXT NOT NULL,
    "responseMin" INTEGER NOT NULL,
    "resolutionMin" INTEGER NOT NULL,
    "clock24x7" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "SlaPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EscalationLevel" (
    "id" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "contact" TEXT NOT NULL,
    "contactRole" "Role",
    "triggerPct" INTEGER NOT NULL,
    "channels" TEXT NOT NULL DEFAULT 'Email',

    CONSTRAINT "EscalationLevel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Ticket" (
    "id" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "contractId" TEXT,
    "type" "TicketType" NOT NULL,
    "priority" TEXT NOT NULL DEFAULT 'P3',
    "moduleId" TEXT,
    "gapId" TEXT,
    "subject" TEXT NOT NULL,
    "description" TEXT,
    "raisedById" TEXT,
    "requesterName" TEXT NOT NULL,
    "requesterEmail" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'IN_APP',
    "assigneeId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "ccEmails" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "firstResponseAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "pausedSince" TIMESTAMP(3),
    "pausedMinutes" INTEGER NOT NULL DEFAULT 0,
    "hoursLogged" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "breachReason" TEXT,
    "escalatedTo" TEXT,
    "riskNotified" BOOLEAN NOT NULL DEFAULT false,
    "breachNotified" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "Ticket_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TicketMessage" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "authorId" TEXT,
    "authorName" TEXT NOT NULL,
    "internal" BOOLEAN NOT NULL DEFAULT false,
    "body" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TicketMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TicketEmailRule" (
    "id" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "to" TEXT[],
    "cc" TEXT[],
    "subjectTpl" TEXT NOT NULL,
    "bodyTpl" TEXT NOT NULL,

    CONSTRAINT "TicketEmailRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TicketEmail" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "event" TEXT NOT NULL,
    "to" TEXT[],
    "cc" TEXT[],
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',

    CONSTRAINT "TicketEmail_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AmsHours" (
    "id" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "ticketId" TEXT,
    "crId" TEXT,
    "userId" TEXT,
    "hours" DOUBLE PRECISION NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "note" TEXT,

    CONSTRAINT "AmsHours_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AmsHeldEmail" (
    "id" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "from" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL DEFAULT 'HELD',

    CONSTRAINT "AmsHeldEmail_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RateCard" (
    "id" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "costRate" DECIMAL(12,2) NOT NULL,
    "billRate" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "RateCard_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChangeRequest" (
    "id" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "moduleId" TEXT,
    "milestoneId" TEXT,
    "ticketId" TEXT,
    "title" TEXT NOT NULL,
    "reason" TEXT,
    "source" TEXT NOT NULL DEFAULT 'CUSTOMER_REQUEST',
    "sourceRef" TEXT,
    "requestedById" TEXT,
    "requestedByName" TEXT NOT NULL,
    "stage" TEXT NOT NULL DEFAULT 'DRAFT',
    "offAtStage" TEXT,
    "billing" TEXT NOT NULL DEFAULT 'BILLABLE',
    "pricing" TEXT NOT NULL DEFAULT 'TM',
    "fixedPrice" DECIMAL(14,2),
    "scheduleImpactDays" INTEGER NOT NULL DEFAULT 0,
    "impact" TEXT,
    "changeOrderNo" TEXT,
    "changeOrderAt" TIMESTAMP(3),
    "invoiceNo" TEXT,
    "invoiceAmount" DECIMAL(14,2),
    "invoicedAt" TIMESTAMP(3),
    "deliveryTaskId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChangeRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrEffort" (
    "id" TEXT NOT NULL,
    "crId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "hours" DOUBLE PRECISION NOT NULL,
    "costRate" DECIMAL(12,2) NOT NULL,
    "billRate" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "CrEffort_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrApproval" (
    "id" TEXT NOT NULL,
    "crId" TEXT NOT NULL,
    "step" TEXT NOT NULL,
    "approverRole" "Role",
    "approverId" TEXT,
    "approverName" TEXT NOT NULL,
    "decision" TEXT NOT NULL,
    "comment" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CrApproval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrLog" (
    "id" TEXT NOT NULL,
    "crId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "who" TEXT NOT NULL,
    "text" TEXT NOT NULL,

    CONSTRAINT "CrLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AmsContract_mailbox_key" ON "AmsContract"("mailbox");

-- CreateIndex
CREATE UNIQUE INDEX "SlaPolicy_contractId_priority_key" ON "SlaPolicy"("contractId", "priority");

-- CreateIndex
CREATE UNIQUE INDEX "EscalationLevel_contractId_level_key" ON "EscalationLevel"("contractId", "level");

-- CreateIndex
CREATE UNIQUE INDEX "Ticket_ref_key" ON "Ticket"("ref");

-- CreateIndex
CREATE INDEX "Ticket_programId_status_idx" ON "Ticket"("programId", "status");

-- CreateIndex
CREATE INDEX "Ticket_assigneeId_idx" ON "Ticket"("assigneeId");

-- CreateIndex
CREATE INDEX "TicketMessage_ticketId_at_idx" ON "TicketMessage"("ticketId", "at");

-- CreateIndex
CREATE UNIQUE INDEX "TicketEmailRule_programId_event_key" ON "TicketEmailRule"("programId", "event");

-- CreateIndex
CREATE INDEX "TicketEmail_ticketId_at_idx" ON "TicketEmail"("ticketId", "at");

-- CreateIndex
CREATE INDEX "AmsHours_contractId_at_idx" ON "AmsHours"("contractId", "at");

-- CreateIndex
CREATE UNIQUE INDEX "RateCard_role_currency_key" ON "RateCard"("role", "currency");

-- CreateIndex
CREATE UNIQUE INDEX "ChangeRequest_ref_key" ON "ChangeRequest"("ref");

-- CreateIndex
CREATE INDEX "ChangeRequest_programId_stage_idx" ON "ChangeRequest"("programId", "stage");

-- CreateIndex
CREATE INDEX "CrLog_crId_at_idx" ON "CrLog"("crId", "at");

-- AddForeignKey
ALTER TABLE "AmsContract" ADD CONSTRAINT "AmsContract_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SlaPolicy" ADD CONSTRAINT "SlaPolicy_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "AmsContract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EscalationLevel" ADD CONSTRAINT "EscalationLevel_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "AmsContract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "AmsContract"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_moduleId_fkey" FOREIGN KEY ("moduleId") REFERENCES "Module"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_gapId_fkey" FOREIGN KEY ("gapId") REFERENCES "Gap"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_raisedById_fkey" FOREIGN KEY ("raisedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TicketMessage" ADD CONSTRAINT "TicketMessage_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TicketEmail" ADD CONSTRAINT "TicketEmail_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AmsHours" ADD CONSTRAINT "AmsHours_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "AmsContract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AmsHours" ADD CONSTRAINT "AmsHours_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AmsHeldEmail" ADD CONSTRAINT "AmsHeldEmail_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "AmsContract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChangeRequest" ADD CONSTRAINT "ChangeRequest_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChangeRequest" ADD CONSTRAINT "ChangeRequest_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrEffort" ADD CONSTRAINT "CrEffort_crId_fkey" FOREIGN KEY ("crId") REFERENCES "ChangeRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrApproval" ADD CONSTRAINT "CrApproval_crId_fkey" FOREIGN KEY ("crId") REFERENCES "ChangeRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrLog" ADD CONSTRAINT "CrLog_crId_fkey" FOREIGN KEY ("crId") REFERENCES "ChangeRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
