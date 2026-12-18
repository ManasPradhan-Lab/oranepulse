-- CreateTable
CREATE TABLE "StickyNote" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT 'y',
    "page" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StickyNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BillingEvent" (
    "id" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "milestoneId" TEXT,
    "label" TEXT NOT NULL,
    "due" TIMESTAMP(3) NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PLANNED',
    "invoiceNo" TEXT,
    "invoicedOn" TIMESTAMP(3),
    "paidOn" TIMESTAMP(3),

    CONSTRAINT "BillingEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CostLine" (
    "id" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "month" TIMESTAMP(3) NOT NULL,
    "category" TEXT NOT NULL,
    "label" TEXT,
    "amount" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "CostLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProgramFinance" (
    "programId" TEXT NOT NULL,
    "budgetCost" DECIMAL(14,2),
    "targetMarginPct" DOUBLE PRECISION NOT NULL DEFAULT 25,

    CONSTRAINT "ProgramFinance_pkey" PRIMARY KEY ("programId")
);

-- CreateTable
CREATE TABLE "ProgressSnapshot" (
    "programId" TEXT NOT NULL,
    "asOf" TIMESTAMP(3) NOT NULL,
    "actualPct" DOUBLE PRECISION NOT NULL,
    "expectedPct" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "ProgressSnapshot_pkey" PRIMARY KEY ("programId","asOf")
);

-- CreateIndex
CREATE INDEX "StickyNote_userId_idx" ON "StickyNote"("userId");

-- CreateIndex
CREATE INDEX "BillingEvent_programId_due_idx" ON "BillingEvent"("programId", "due");

-- CreateIndex
CREATE INDEX "CostLine_programId_month_idx" ON "CostLine"("programId", "month");
