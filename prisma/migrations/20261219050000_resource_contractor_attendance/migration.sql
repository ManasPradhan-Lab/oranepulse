-- Resource: contractor company (Masters list) and whether attendance applies (additive).
ALTER TABLE "Resource" ADD COLUMN "contractorCompany" TEXT;
ALTER TABLE "Resource" ADD COLUMN "attendanceApplicable" BOOLEAN NOT NULL DEFAULT true;

-- User: profile photo (My Profile).
ALTER TABLE "User" ADD COLUMN "photoKey" TEXT;
