-- Resource: General Management (additive). Salary is company overhead shared by all programs; no program allocation, no timesheet.
ALTER TABLE "Resource" ADD COLUMN "generalManagement" BOOLEAN NOT NULL DEFAULT false;
