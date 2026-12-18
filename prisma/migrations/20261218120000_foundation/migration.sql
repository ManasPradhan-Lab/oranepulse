-- AlterTable
ALTER TABLE "Dependency" ADD COLUMN     "customerOwner" TEXT,
ADD COLUMN     "internalOwner" TEXT,
ADD COLUMN     "linkedGapCodes" TEXT[],
ADD COLUMN     "log" TEXT,
ADD COLUMN     "raisedOn" TIMESTAMP(3),
ADD COLUMN     "ref" TEXT,
ADD COLUMN     "requestType" TEXT,
ADD COLUMN     "stream" TEXT,
ADD COLUMN     "taskId" TEXT;

-- AlterTable
ALTER TABLE "Gap" ADD COLUMN     "deliveredBy" TEXT,
ADD COLUMN     "due" TIMESTAMP(3),
ADD COLUMN     "gapType" TEXT,
ADD COLUMN     "sourceStatus" TEXT;

-- AlterTable
ALTER TABLE "Milestone" ADD COLUMN     "ref" TEXT;

-- AlterTable
ALTER TABLE "Risk" ADD COLUMN     "module" TEXT,
ADD COLUMN     "ownerName" TEXT,
ADD COLUMN     "ref" TEXT,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'Open';

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "activityCode" TEXT,
ADD COLUMN     "coOwnerId" TEXT,
ADD COLUMN     "lifecycleStep" TEXT,
ADD COLUMN     "sourceStatus" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "sessionVersion" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "ProjectType" (
    "digit" INTEGER NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "ProjectType_pkey" PRIMARY KEY ("digit")
);

-- CreateTable
CREATE TABLE "OpenItem" (
    "id" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "area" TEXT,
    "title" TEXT NOT NULL,
    "impact" TEXT,
    "owner" TEXT,
    "neededBy" TEXT,
    "linkedGapCode" TEXT,
    "status" TEXT NOT NULL DEFAULT 'Open',

    CONSTRAINT "OpenItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Deliverable" (
    "id" TEXT NOT NULL,
    "streamId" TEXT,
    "milestoneId" TEXT,
    "title" TEXT NOT NULL,
    "planLink" TEXT,
    "buildStatus" TEXT,
    "customerSignoff" TEXT,
    "evidence" TEXT,

    CONSTRAINT "Deliverable_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScopeItem" (
    "id" TEXT NOT NULL,
    "moduleId" TEXT NOT NULL,
    "processArea" TEXT,
    "processCode" TEXT,
    "title" TEXT NOT NULL,
    "detail" TEXT,
    "type" TEXT,
    "ownerName" TEXT,
    "source" TEXT NOT NULL DEFAULT 'CONTRACT',
    "status" TEXT NOT NULL DEFAULT 'OPEN',

    CONSTRAINT "ScopeItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Lifecycle" (
    "id" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "itemType" TEXT NOT NULL,
    "steps" JSONB NOT NULL,

    CONSTRAINT "Lifecycle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomField" (
    "programId" TEXT NOT NULL,
    "slot" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'text',

    CONSTRAINT "CustomField_pkey" PRIMARY KEY ("programId","slot")
);

-- CreateTable
CREATE TABLE "OtpCode" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OtpCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccessRequest" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "side" TEXT NOT NULL,
    "programId" TEXT,
    "roleWanted" "Role" NOT NULL,
    "reason" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccessRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT,
    "action" TEXT NOT NULL,
    "entity" TEXT,
    "entityId" TEXT,
    "detail" JSONB,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Lifecycle_programId_itemType_key" ON "Lifecycle"("programId", "itemType");

-- CreateIndex
CREATE INDEX "OtpCode_userId_purpose_idx" ON "OtpCode"("userId", "purpose");

-- CreateIndex
CREATE INDEX "AccessRequest_status_idx" ON "AccessRequest"("status");

-- CreateIndex
CREATE INDEX "AuditLog_entity_entityId_idx" ON "AuditLog"("entity", "entityId");

-- CreateIndex
CREATE INDEX "AuditLog_at_idx" ON "AuditLog"("at");

-- CreateIndex
CREATE UNIQUE INDEX "Dependency_ref_key" ON "Dependency"("ref");

-- CreateIndex
CREATE UNIQUE INDEX "Milestone_ref_key" ON "Milestone"("ref");

-- CreateIndex
CREATE UNIQUE INDEX "Risk_ref_key" ON "Risk"("ref");

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_coOwnerId_fkey" FOREIGN KEY ("coOwnerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Dependency" ADD CONSTRAINT "Dependency_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpenItem" ADD CONSTRAINT "OpenItem_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deliverable" ADD CONSTRAINT "Deliverable_streamId_fkey" FOREIGN KEY ("streamId") REFERENCES "Stream"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deliverable" ADD CONSTRAINT "Deliverable_milestoneId_fkey" FOREIGN KEY ("milestoneId") REFERENCES "Milestone"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScopeItem" ADD CONSTRAINT "ScopeItem_moduleId_fkey" FOREIGN KEY ("moduleId") REFERENCES "Module"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lifecycle" ADD CONSTRAINT "Lifecycle_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomField" ADD CONSTRAINT "CustomField_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OtpCode" ADD CONSTRAINT "OtpCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessRequest" ADD CONSTRAINT "AccessRequest_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessRequest" ADD CONSTRAINT "AccessRequest_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

