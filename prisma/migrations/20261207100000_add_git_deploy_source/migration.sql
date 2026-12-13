-- AlterTable
ALTER TABLE "environments" ADD COLUMN "git_deploy_source" TEXT NOT NULL DEFAULT 'branch';
