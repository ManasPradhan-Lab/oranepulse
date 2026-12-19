-- Resource: General Management level (additive). ORG = organization-level overhead (all programs, no allocation);
-- PROJECT = project-level overhead (allocated to programs without a module, carried by those programs as overhead).
ALTER TABLE "Resource" ADD COLUMN "gmLevel" TEXT NOT NULL DEFAULT 'ORG';
