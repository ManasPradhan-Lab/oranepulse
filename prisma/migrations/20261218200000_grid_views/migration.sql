-- CreateTable
CREATE TABLE "GridView" (
    "id" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "shared" BOOLEAN NOT NULL DEFAULT false,
    "config" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GridView_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GridViewDefault" (
    "userId" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "viewId" TEXT NOT NULL,

    CONSTRAINT "GridViewDefault_pkey" PRIMARY KEY ("userId","programId")
);

-- CreateIndex
CREATE INDEX "GridView_programId_idx" ON "GridView"("programId");

