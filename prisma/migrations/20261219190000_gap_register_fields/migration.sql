-- Gap register columns: Source Document, Area, AS-IS, TO-BE, Resolution (Status uses sourceStatus).
-- AlterTable
ALTER TABLE "Gap" ADD COLUMN     "area" TEXT,
ADD COLUMN     "asIs" TEXT,
ADD COLUMN     "resolution" TEXT,
ADD COLUMN     "sourceDoc" TEXT,
ADD COLUMN     "toBe" TEXT;

