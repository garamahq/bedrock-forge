-- Phase 1.4: Replace partial unique indexes on security_scan_schedules with standard
-- PostgreSQL UNIQUE indexes so Prisma .upsert() ON CONFLICT ("server_id") / ("environment_id")
-- succeeds without SQLSTATE 42P10 while still allowing multiple NULL rows.
DROP INDEX IF EXISTS "security_scan_schedules_server_id_key";
DROP INDEX IF EXISTS "security_scan_schedules_environment_id_key";
CREATE UNIQUE INDEX "security_scan_schedules_server_id_key" ON "security_scan_schedules"("server_id");
CREATE UNIQUE INDEX "security_scan_schedules_environment_id_key" ON "security_scan_schedules"("environment_id");

-- Phase 2.1: Periodic server telemetry, OS/kernel/panel update intelligence, and RAID/SMART health
ALTER TABLE "servers"
  ADD COLUMN IF NOT EXISTS "os_name" TEXT,
  ADD COLUMN IF NOT EXISTS "kernel_version" TEXT,
  ADD COLUMN IF NOT EXISTS "ols_version" TEXT,
  ADD COLUMN IF NOT EXISTS "cpu_cores" INTEGER,
  ADD COLUMN IF NOT EXISTS "cpu_usage" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "load_1m" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "memory_used_mb" INTEGER,
  ADD COLUMN IF NOT EXISTS "memory_total_mb" INTEGER,
  ADD COLUMN IF NOT EXISTS "swap_used_mb" INTEGER,
  ADD COLUMN IF NOT EXISTS "swap_total_mb" INTEGER,
  ADD COLUMN IF NOT EXISTS "disk_used_gb" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "disk_total_gb" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "uptime_seconds" INTEGER,
  ADD COLUMN IF NOT EXISTS "last_reboot_at" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "reboot_required" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "pending_updates" INTEGER,
  ADD COLUMN IF NOT EXISTS "pending_security_updates" INTEGER,
  ADD COLUMN IF NOT EXISTS "raid_status" TEXT,
  ADD COLUMN IF NOT EXISTS "raid_detail" TEXT,
  ADD COLUMN IF NOT EXISTS "smart_status" TEXT,
  ADD COLUMN IF NOT EXISTS "failed_services_count" INTEGER,
  ADD COLUMN IF NOT EXISTS "failed_services" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "telemetry_updated_at" TIMESTAMPTZ;

ALTER TABLE "server_metrics"
  ADD COLUMN IF NOT EXISTS "swap_used_mb" INTEGER,
  ADD COLUMN IF NOT EXISTS "swap_total_mb" INTEGER;

ALTER TABLE "maintenance_windows"
  ADD COLUMN IF NOT EXISTS "completion_notified_at" TIMESTAMPTZ;
