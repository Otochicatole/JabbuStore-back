-- AlterTable
ALTER TABLE "AdminSettings" ADD COLUMN "autoRejectEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AdminSettings" ADD COLUMN "autoRejectDays" INTEGER NOT NULL DEFAULT 1;
