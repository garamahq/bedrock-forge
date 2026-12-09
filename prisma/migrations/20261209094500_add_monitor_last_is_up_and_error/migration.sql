-- AlterTable
ALTER TABLE "monitors"
ADD COLUMN "last_is_up" BOOLEAN,
ADD COLUMN "last_error" TEXT;
