-- Resource master data (additive): Employee ID, weekly hours and phone.
ALTER TABLE "Resource" ADD COLUMN "employeeId" TEXT;
ALTER TABLE "Resource" ADD COLUMN "weeklyHours" DOUBLE PRECISION;
ALTER TABLE "Resource" ADD COLUMN "phone" TEXT;
CREATE UNIQUE INDEX "Resource_employeeId_key" ON "Resource"("employeeId");
