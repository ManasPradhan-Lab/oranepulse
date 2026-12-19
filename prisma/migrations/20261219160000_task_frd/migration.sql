-- Plan Grid FRD column (Manas 19 Dec): a task's FRD; its Gap IDs (TaskGap) are picked from that FRD. Additive.
ALTER TABLE "Task" ADD COLUMN "frdId" TEXT;
CREATE INDEX "Task_frdId_idx" ON "Task"("frdId");
ALTER TABLE "Task" ADD CONSTRAINT "Task_frdId_fkey" FOREIGN KEY ("frdId") REFERENCES "Frd"("id") ON DELETE SET NULL ON UPDATE CASCADE;
