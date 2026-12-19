-- Global User switch (Admin > Users). Additive.
ALTER TABLE "User" ADD COLUMN "globalAccess" BOOLEAN NOT NULL DEFAULT false;
