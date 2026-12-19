-- Solution IDs of a Gap (FRD -> Gap -> Solution -> tasks), and which Solution a linked task delivers.
-- AlterTable
ALTER TABLE "TaskGap" ADD COLUMN     "solutionId" TEXT;

-- CreateTable
CREATE TABLE "Solution" (
    "id" TEXT NOT NULL,
    "gapId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "type" TEXT,
    "title" TEXT NOT NULL,
    "documentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Solution_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Solution_gapId_idx" ON "Solution"("gapId");

-- AddForeignKey
ALTER TABLE "Solution" ADD CONSTRAINT "Solution_gapId_fkey" FOREIGN KEY ("gapId") REFERENCES "Gap"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Solution" ADD CONSTRAINT "Solution_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskGap" ADD CONSTRAINT "TaskGap_solutionId_fkey" FOREIGN KEY ("solutionId") REFERENCES "Solution"("id") ON DELETE SET NULL ON UPDATE CASCADE;

