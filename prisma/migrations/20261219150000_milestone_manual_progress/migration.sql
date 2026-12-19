-- Additive: progress typed by hand on a milestone (null = roll up from tasks).
ALTER TABLE "Milestone" ADD COLUMN "manualPct" DOUBLE PRECISION;
ALTER TABLE "Milestone" ADD COLUMN "manualPctAt" TIMESTAMP(3);
