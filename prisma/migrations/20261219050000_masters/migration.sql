-- Masters (Admin > Masters): editable dropdown lists, and retiring portfolios and customers. Additive only.
ALTER TABLE "Portfolio" ADD COLUMN "active" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Portfolio" ADD COLUMN "sort" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Customer" ADD COLUMN "active" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "MasterValue" (
    "id" TEXT NOT NULL,
    "list" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,
    CONSTRAINT "MasterValue_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "MasterValue_list_label_key" ON "MasterValue"("list", "label");
CREATE INDEX "MasterValue_list_sort_idx" ON "MasterValue"("list", "sort");
