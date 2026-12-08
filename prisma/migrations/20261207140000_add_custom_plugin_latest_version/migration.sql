-- AlterTable
ALTER TABLE "custom_plugins"
ADD COLUMN "latest_version" TEXT,
ADD COLUMN "version_checked_at" TIMESTAMPTZ;
