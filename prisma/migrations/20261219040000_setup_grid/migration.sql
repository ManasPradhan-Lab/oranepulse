-- Program setup grid (19 Dec): sub-modules, module milestones and milestone planned start. Additive only.
ALTER TABLE "Module" ADD COLUMN "parentId" TEXT;
ALTER TABLE "Milestone" ADD COLUMN "moduleId" TEXT;
ALTER TABLE "Milestone" ADD COLUMN "start" TIMESTAMP(3);
ALTER TABLE "Module" ADD CONSTRAINT "Module_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Module"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Milestone" ADD CONSTRAINT "Milestone_moduleId_fkey" FOREIGN KEY ("moduleId") REFERENCES "Module"("id") ON DELETE SET NULL ON UPDATE CASCADE;
