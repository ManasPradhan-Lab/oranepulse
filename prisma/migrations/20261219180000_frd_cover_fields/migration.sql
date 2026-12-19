-- FRD cover page fields (all optional): date, prepared/reviewed by, project, source sessions, scope.
-- AlterTable
ALTER TABLE "Frd" ADD COLUMN     "docDate" TEXT,
ADD COLUMN     "preparedBy" TEXT,
ADD COLUMN     "project" TEXT,
ADD COLUMN     "reviewedBy" TEXT,
ADD COLUMN     "scope" TEXT,
ADD COLUMN     "sourceSessions" TEXT;

