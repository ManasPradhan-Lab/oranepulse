-- AlterTable
ALTER TABLE "Deliverable" ADD COLUMN     "due" TIMESTAMP(3),
ADD COLUMN     "evidenceDocId" TEXT,
ADD COLUMN     "ownerName" TEXT,
ADD COLUMN     "programId" TEXT,
ADD COLUMN     "signedOffAt" TIMESTAMP(3),
ADD COLUMN     "signedOffById" TEXT;

-- AlterTable
ALTER TABLE "Dependency" ADD COLUMN     "closedOn" TIMESTAMP(3),
ADD COLUMN     "ownerId" TEXT;

-- AlterTable
ALTER TABLE "Frd" ADD COLUMN     "documentId" TEXT,
ADD COLUMN     "ref" TEXT,
ADD COLUMN     "signedBy" TEXT,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'DRAFT';

-- AlterTable
ALTER TABLE "Gap" ADD COLUMN     "detail" TEXT,
ADD COLUMN     "priority" TEXT,
ADD COLUMN     "signedOffAt" TIMESTAMP(3),
ADD COLUMN     "signedOffById" TEXT,
ADD COLUMN     "signoffComment" TEXT;

-- AlterTable
ALTER TABLE "OpenItem" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "decidedBy" TEXT,
ADD COLUMN     "decidedOn" TIMESTAMP(3),
ADD COLUMN     "decision" TEXT,
ADD COLUMN     "dueDate" TIMESTAMP(3),
ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'OPEN_ITEM',
ADD COLUMN     "ref" TEXT;

-- AlterTable
ALTER TABLE "Risk" ADD COLUMN     "closedOn" TIMESTAMP(3),
ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "dueDate" TIMESTAMP(3),
ADD COLUMN     "impactScore" INTEGER,
ADD COLUMN     "likelihood" INTEGER;

-- CreateTable
CREATE TABLE "DependencyTask" (
    "dependencyId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,

    CONSTRAINT "DependencyTask_pkey" PRIMARY KEY ("dependencyId","taskId")
);

-- CreateTable
CREATE TABLE "EscalationRule" (
    "id" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "daysLate" INTEGER NOT NULL,
    "notify" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "EscalationRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecordNote" (
    "id" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'NOTE',
    "text" TEXT NOT NULL,

    CONSTRAINT "RecordNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocFolder" (
    "id" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "vault" TEXT NOT NULL DEFAULT 'PROJECT',
    "parentId" TEXT,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "internal" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "DocFolder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Document" (
    "id" TEXT NOT NULL,
    "ref" TEXT,
    "programId" TEXT NOT NULL,
    "vault" TEXT NOT NULL DEFAULT 'PROJECT',
    "folderId" TEXT,
    "title" TEXT NOT NULL,
    "kind" TEXT,
    "linkedType" TEXT,
    "linkedId" TEXT,
    "currentVersion" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentVersion" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "note" TEXT,
    "uploadedById" TEXT,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentVersion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EscalationRule_programId_level_key" ON "EscalationRule"("programId", "level");

-- CreateIndex
CREATE INDEX "RecordNote_entity_entityId_idx" ON "RecordNote"("entity", "entityId");

-- CreateIndex
CREATE UNIQUE INDEX "DocFolder_programId_vault_parentId_name_key" ON "DocFolder"("programId", "vault", "parentId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "Document_ref_key" ON "Document"("ref");

-- CreateIndex
CREATE INDEX "Document_programId_vault_idx" ON "Document"("programId", "vault");

-- CreateIndex
CREATE INDEX "Document_linkedType_linkedId_idx" ON "Document"("linkedType", "linkedId");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentVersion_storageKey_key" ON "DocumentVersion"("storageKey");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentVersion_documentId_version_key" ON "DocumentVersion"("documentId", "version");

-- CreateIndex
CREATE INDEX "Dependency_programId_status_idx" ON "Dependency"("programId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Frd_ref_key" ON "Frd"("ref");

-- CreateIndex
CREATE UNIQUE INDEX "Frd_documentId_key" ON "Frd"("documentId");

-- CreateIndex
CREATE INDEX "Gap_frdId_idx" ON "Gap"("frdId");

-- CreateIndex
CREATE UNIQUE INDEX "OpenItem_ref_key" ON "OpenItem"("ref");

-- AddForeignKey
ALTER TABLE "Frd" ADD CONSTRAINT "Frd_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Gap" ADD CONSTRAINT "Gap_signedOffById_fkey" FOREIGN KEY ("signedOffById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Dependency" ADD CONSTRAINT "Dependency_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deliverable" ADD CONSTRAINT "Deliverable_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deliverable" ADD CONSTRAINT "Deliverable_evidenceDocId_fkey" FOREIGN KEY ("evidenceDocId") REFERENCES "Document"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deliverable" ADD CONSTRAINT "Deliverable_signedOffById_fkey" FOREIGN KEY ("signedOffById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DependencyTask" ADD CONSTRAINT "DependencyTask_dependencyId_fkey" FOREIGN KEY ("dependencyId") REFERENCES "Dependency"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DependencyTask" ADD CONSTRAINT "DependencyTask_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EscalationRule" ADD CONSTRAINT "EscalationRule_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordNote" ADD CONSTRAINT "RecordNote_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordNote" ADD CONSTRAINT "RecordNote_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocFolder" ADD CONSTRAINT "DocFolder_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocFolder" ADD CONSTRAINT "DocFolder_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "DocFolder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_folderId_fkey" FOREIGN KEY ("folderId") REFERENCES "DocFolder"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentVersion" ADD CONSTRAINT "DocumentVersion_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentVersion" ADD CONSTRAINT "DocumentVersion_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

