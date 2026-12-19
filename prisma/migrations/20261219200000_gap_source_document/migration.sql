-- Gap Source Document picked from Documents.
-- AlterTable
ALTER TABLE "Gap" ADD COLUMN     "sourceDocId" TEXT;

-- AddForeignKey
ALTER TABLE "Gap" ADD CONSTRAINT "Gap_sourceDocId_fkey" FOREIGN KEY ("sourceDocId") REFERENCES "Document"("id") ON DELETE SET NULL ON UPDATE CASCADE;

