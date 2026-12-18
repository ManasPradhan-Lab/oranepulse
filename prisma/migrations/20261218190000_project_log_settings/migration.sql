-- AlterTable
ALTER TABLE "AuditLog" ADD COLUMN     "kind" TEXT,
ADD COLUMN     "programId" TEXT,
ADD COLUMN     "ref" TEXT,
ADD COLUMN     "summary" TEXT;

-- AlterTable
ALTER TABLE "Program" ADD COLUMN     "closedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "ProgramSetting" (
    "programId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProgramSetting_pkey" PRIMARY KEY ("programId","key")
);

-- CreateIndex
CREATE INDEX "AuditLog_programId_at_idx" ON "AuditLog"("programId", "at");

