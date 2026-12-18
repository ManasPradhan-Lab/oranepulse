-- CreateTable
CREATE TABLE "TaskAssignee" (
    "taskId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "TaskAssignee_pkey" PRIMARY KEY ("taskId","userId")
);

-- CreateIndex
CREATE INDEX "TaskAssignee_userId_idx" ON "TaskAssignee"("userId");

-- AddForeignKey
ALTER TABLE "TaskAssignee" ADD CONSTRAINT "TaskAssignee_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskAssignee" ADD CONSTRAINT "TaskAssignee_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Backfill: owner text like "Umar / Sugandha" or "A, B & C" assigns the task to every named user.
INSERT INTO "TaskAssignee" ("taskId", "userId")
SELECT DISTINCT t.id, u.id
FROM "Task" t
CROSS JOIN LATERAL regexp_split_to_table(t."ownerName", '\s*(/|,|&|;|\+)\s*|\s+and\s+') AS n(name)
JOIN "User" u ON lower(u.name) = lower(trim(n.name))
WHERE t."ownerName" IS NOT NULL AND trim(n.name) <> ''
ON CONFLICT DO NOTHING;
INSERT INTO "TaskAssignee" ("taskId", "userId")
SELECT t.id, t."ownerId" FROM "Task" t WHERE t."ownerId" IS NOT NULL
ON CONFLICT DO NOTHING;
