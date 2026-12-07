# Composer-First Updates Sync (Core, Plugins & Themes) Implementation Plan

> **For agentic workers:** Execute the plan task by task following TDD, `AGENTS.md`, and `docs/superpowers/specs/2026-12-06-composer-updates-sync-design.md`. Every task ends with passing unit tests and build/typecheck checks before committing.

**Goal:** Build Phase 3 — a Bedrock Composer-first version comparison and updates promotion workflow allowing users to compare WordPress Core, Plugins, and Themes between two environments and promote all Composer lockfile updates or any custom selection (Core, Plugins, Themes, All) safely with snapshot rollback and HTTP health checks.

**Architecture:** Shared Zod contracts in `packages/shared`; read-only PHP inspection (`updates-compare.php`) + Composer promotion script (`composer-updates-sync.php`) in `apps/worker/scripts/`; `SyncUpdatesService` + endpoints (`POST /sync/updates/compare`, `POST /sync/updates/push`) in `apps/api/src/modules/sync/`; worker `SyncUpdatesService` / `SyncProcessor` orchestration + Bedrock `wp:core-update` fix in `apps/worker`; and a colocated `UpdatesSyncPanel` + `VersionCompareTable` inside `apps/web/src/pages/project-detail/sync/`.

**Tech Stack:** TypeScript (strict), NestJS, BullMQ, Zod, Prisma, PHP 8+, Composer CLI, WP-CLI, React 19, TanStack Query v5, Vitest, Jest.

**Spec:** `docs/superpowers/specs/2026-12-06-composer-updates-sync-design.md`

## Global Constraints

- Follow `AGENTS.md`: Controller -> Service -> Repository in API; no `PrismaService` in controllers/services; no `any` or `as any`; all queue/job constants and job schemas live in `packages/shared`.
- Never execute shell commands with unvalidated slugs/packages: validate slugs (`/^[a-z0-9][a-z0-9._-]*$/i`), package names (`/^[a-z0-9_-]+\/[a-z0-9_-]+$/`), and quote all paths with `shellQuote` / `escapeshellarg`.
- Keep all Bedrock Composer updates authoritative (`composer.json` + `composer.lock`); never touch `.env`, `wp-config.php`, `.htaccess`, `uploads/`, or content tables (`wp core update-db --skip-plugins` runs only when Core changes).
- Run `pnpm --filter @bedrock-forge/shared build` whenever `packages/shared/src/*` changes before testing downstream apps.

## Review Focus

1. **Exact Staging Version Parity in Selective Mode:** When Source's `composer.json` allows `^9.4` and `composer.lock` pins `9.4.2`, selective update on Target must resolve/pin `9.4.2` (not blindly jump to an untested `9.5.0` on upstream) without leaving `composer.lock` out of sync.
2. **Untouched Target-Only Plugins/Themes:** Target-only extensions must NEVER be deleted during `lockfile` or `selective` Composer/rsync updates unless explicitly marked; custom extensions use per-slug subdirectory paths (`<contentPath>/plugins/<slug>`), never `--delete` on the parent `plugins/` directory.
3. **Mixed VCS / GitHub Monorepo + Packagist Packages:** Selecting a GitHub VCS package or `extra.monorepo-sources` entry from Source must copy its repository/source definition into Target's `composer.json` if missing before running `composer update`, otherwise Composer fails with "package not found".
4. **Automatic Rollback on Composer or Health-Check Failure:** If `composer install/update`, custom directory sync, or `checkSiteHealth(targetEnv.url)` fails, the worker must restore `composer.json`, `composer.lock`, run `composer install --no-dev --no-interaction`, restore custom extension folders from the temporary snapshot, and remove `/tmp/bf_updates_snapshot_*` in `finally`.
5. **UI Selection & Stale Comparison Invalidation:** Changing `sourceEnvironmentId` or `targetEnvironmentId` in `UpdatesSyncPanel` must clear or invalidate stale comparison results so a user never submits a sync payload derived from an earlier environment pair.

---

### Task 1: Shared Queue Constants, Job Schemas & Comparison Contracts

**Files:**
- Modify: `packages/shared/src/queues.ts`
- Modify: `packages/shared/src/types.ts`

**Interfaces:**
- Produces: `JOB_TYPES.SYNC_UPDATES`, `UpdatesCompareResponse`, `UpdatesCompareItem`, `SyncUpdatesPayload`, `SyncUpdatesPayloadSchema`, `UpdatesCompareResponseSchema`

- [ ] **Step 1:** Add `SYNC_UPDATES: "sync:updates"` to `JOB_TYPES` in `packages/shared/src/queues.ts`.
- [ ] **Step 2:** Add Zod schemas and exported TypeScript types in `packages/shared/src/types.ts` for `UpdatesSyncMode`, `ExtensionManagement` (`"composer" | "monorepo" | "custom"`), `VersionDiffStatus`, `UpdatesCompareItem`, `UpdatesCompareResponse`, and `SyncUpdatesPayload` (`mode`, `includeCore`, `pluginSlugs`, `themeSlugs`, `skipSafetyBackup`, plus `.refine()` rejecting `sourceEnvironmentId === targetEnvironmentId` and empty selective requests).
- [ ] **Step 3:** Run `pnpm --filter @bedrock-forge/shared build` and verify clean compile.
- [ ] **Step 4:** Commit `feat(shared): add SYNC_UPDATES job type and version comparison contracts`.

---

### Task 2: PHP Remote Probe (`updates-compare.php`) & Composer Sync (`composer-updates-sync.php`) Scripts

**Files:**
- Create: `apps/worker/scripts/updates-compare.php`
- Create: `apps/worker/scripts/composer-updates-sync.php`
- Create: `apps/worker/src/scripts/updates-sync-scripts.spec.ts`

**Interfaces:**
- Produces: JSON CLI contracts:
  - `php updates-compare.php --docroot=<path>` -> `{ is_bedrock, composer_json_raw, composer_lock_hash, core, plugins, themes, repositories, monorepo_sources }`
  - `php composer-updates-sync.php --docroot=<path> --mode=<lockfile|selective|snapshot|restore> --snapshot=<dir> [--manifest=<json_file>]`

- [ ] **Step 1:** Write `apps/worker/src/scripts/updates-sync-scripts.spec.ts` using temporary Bedrock fixture directories (`composer.json`, `composer.lock`, `web/wp/wp-includes/version.php`, `web/app/plugins/*`, `web/app/themes/*`) testing:
  - `updates-compare.php` detects `roots/wordpress` core version, `wpackagist-plugin/*`, `wpackagist-theme/*`, `monorepo-sources`, and standalone custom plugin/theme headers accurately.
  - `composer-updates-sync.php` `--mode=snapshot` and `--mode=restore` cleanly preserve/restore `composer.json` and `composer.lock`, reject invalid snapshot paths/package names, and merge selective constraints + VCS `repositories` + `monorepo-sources` cleanly via `--dry-run-plan` or fixture test.
- [ ] **Step 2:** Run Vitest/Jest on `updates-sync-scripts.spec.ts` to verify failing test first.
- [ ] **Step 3:** Implement `apps/worker/scripts/updates-compare.php` (read-only) and `apps/worker/scripts/composer-updates-sync.php` (reusing the Composer executable/unreachable-repo resilience logic from `composer-manager.php`).
- [ ] **Step 4:** Run `pnpm --filter @bedrock-forge/worker test -- updates-sync-scripts` and confirm all PHP fixture tests pass.
- [ ] **Step 5:** Commit `feat(worker): add PHP version comparison probe and Composer updates sync scripts`.

---

### Task 3: API Endpoints (`POST /sync/updates/compare` & `POST /sync/updates/push`)

**Files:**
- Modify: `apps/api/src/modules/sync/dto/sync.dto.ts`
- Modify: `apps/api/src/modules/sync/sync.repository.ts`
- Modify: `apps/api/src/modules/sync/sync.service.ts`
- Create: `apps/api/src/modules/sync/sync-updates.service.ts`
- Modify: `apps/api/src/modules/sync/sync.controller.ts`
- Modify: `apps/api/src/modules/sync/sync.module.ts`
- Create: `apps/api/src/modules/sync/sync-updates.service.spec.ts`

**Interfaces:**
- Consumes: `JOB_TYPES.SYNC_UPDATES`, `UpdatesCompareResponse`, `ServersService`, `SyncRepository.createJobExecutionIfIdle`
- Produces: `POST /sync/updates/compare` (returns `UpdatesCompareResponse`), `POST /sync/updates/push` (enqueues `SYNC_UPDATES` via `SyncService.enqueueUpdatesSync`)

- [ ] **Step 1:** Write failing unit tests in `apps/api/src/modules/sync/sync-updates.service.spec.ts` covering:
  - Rejecting same source & target environment IDs, archived projects, non-Bedrock sites.
  - Version diffing logic across Core, Composer Plugins, Monorepo Plugins, Custom GitHub Plugins, and Themes (`source_newer`, `target_newer`, `source_only`, `target_only`, `match`).
  - `SyncService.enqueueUpdatesSync` enforcing `ROLES.ADMIN` for `skipSafetyBackup`, GDrive check when `includeCore || mode === "lockfile"`, and atomic `createJobExecutionIfIdle`.
- [ ] **Step 2:** Implement DTOs (`UpdatesCompareDto`, `SyncUpdatesDto` with strict `class-validator` rules), `SyncUpdatesService` (deploying/running `updates-compare.php` in memory or read-only inline probe over `createRemoteExecutor` + clean diff engine), `SyncService.enqueueUpdatesSync`, and `SyncController` routes (`@Roles(ROLES.MANAGER)`).
- [ ] **Step 3:** Run `pnpm --filter @bedrock-forge/api test -- sync` and `pnpm --filter @bedrock-forge/api build`.
- [ ] **Step 4:** Commit `feat(api): add version comparison and Composer updates sync endpoints`.

---

### Task 4: Worker Execution (`SyncUpdatesService`, `SyncProcessor` & Bedrock `wp:core-update`)

**Files:**
- Create: `apps/worker/src/processors/sync/services/sync-updates.service.ts`
- Create: `apps/worker/src/processors/sync/services/sync-updates.service.spec.ts`
- Modify: `apps/worker/src/processors/sync/sync.processor.ts`
- Modify: `apps/worker/src/processors/sync/sync-processor.module.ts`
- Modify: `apps/worker/src/processors/wp-actions/wp-actions.processor.ts`
- Modify: `apps/worker/src/processors/wp-actions/wp-actions.processor.spec.ts`

**Interfaces:**
- Consumes: `SyncUpdatesPayloadSchema`, `SyncDbService.createSafetyBackup`, `LayoutDetectorService`, `checkSiteHealth`, `composer-updates-sync.php`
- Produces: `SyncUpdatesService.executeUpdatesSync(job, sourceEnv, targetEnv, sourceExecutor, targetExecutor, tracker)`

- [ ] **Step 1:** Write failing unit tests in `sync-updates.service.spec.ts` covering:
  - `mode: "lockfile"` copies `composer.json` + `composer.lock`, runs `composer install`, updates Core DB if Core changed, verifies health check.
  - `mode: "selective"` promotes only selected Core/Plugins/Themes (Composer + selective subdirectory transfer for `custom` extensions without deleting Target-only extensions).
  - Automatic rollback restores `composer.json`, `composer.lock`, runs `composer install`, restores custom directories, and cleans up `/tmp/bf_updates_snapshot_*` when Composer or `checkSiteHealth` fails.
- [ ] **Step 2:** Write failing test in `wp-actions.processor.spec.ts` verifying `processCoreUpdate` uses `composer update roots/wordpress --with-all-dependencies` when `composer.json` declares `roots/wordpress` on Bedrock, falling back to `wp core update` only when non-Composer.
- [ ] **Step 3:** Implement `SyncUpdatesService`, wire `JOB_TYPES.SYNC_UPDATES` in `SyncProcessor.process()`, inject optional `PLUGIN_SCANS` / `THEME_SCANS` queue refresh after completion, and update `WpActionsProcessor.processCoreUpdate`.
- [ ] **Step 4:** Run `pnpm --filter @bedrock-forge/worker test` and `pnpm --filter @bedrock-forge/worker build`.
- [ ] **Step 5:** Commit `feat(worker): execute Composer updates promotion with auto-rollback and Bedrock core update`.

---

### Task 5: Frontend Version Comparison Table & Updates Sync Panel

**Files:**
- Modify: `apps/web/src/pages/project-detail/sync/types.ts`
- Modify: `apps/web/src/pages/project-detail/sync/api.ts`
- Modify: `apps/web/src/pages/project-detail/sync/hooks.ts`
- Create: `apps/web/src/pages/project-detail/sync/components/VersionCompareTable.tsx`
- Create: `apps/web/src/pages/project-detail/sync/components/UpdatesSyncPanel.tsx`
- Create: `apps/web/src/pages/project-detail/sync/components/UpdatesSyncPanel.spec.tsx`
- Modify: `apps/web/src/pages/project-detail/sync/SyncTab.tsx`

**Interfaces:**
- Consumes: `POST /sync/updates/compare`, `POST /sync/updates/push`, `POST /sync/execution/:id/cancel`, WebSocket `job:progress` / `job:completed` / `job:failed`

- [ ] **Step 1:** Write failing Vitest + RTL tests in `UpdatesSyncPanel.spec.tsx` testing:
  - Rendering comparison results (Core, Plugins, Themes), filtering (`All`, `Updates Available`, `Core`, `Plugins`, `Themes`), quick selection actions (`Updates Only`, `All Plugins`, `All Themes`, `Select All`, `Clear`), and Lockfile vs Selective promotion mode.
  - Invalidating stale comparison state when `sourceId` or `targetId` changes.
  - Confirmation modal summary and enqueueing `POST /sync/updates/push`.
- [ ] **Step 2:** Extend `sync/types.ts`, `sync/api.ts`, and `sync/hooks.ts` (`useCompareUpdatesMutation`, `useUpdatesSyncMutation`).
- [ ] **Step 3:** Build `VersionCompareTable.tsx` and `UpdatesSyncPanel.tsx` using semantic design tokens (`--primary`, `--success`, `--warning`, `--destructive`, `--info`, `--muted`), and wire a clean top-level switcher in `SyncTab.tsx` (`Data & Files Sync` | `Updates Sync (Composer)`).
- [ ] **Step 4:** Run `pnpm --filter @bedrock-forge/web test`, `pnpm --filter @bedrock-forge/web lint`, and `pnpm --filter @bedrock-forge/web build`.
- [ ] **Step 5:** Commit `feat(web): add Composer version comparison table and updates sync panel`.

---

### Task 6: End-to-End Verification & Local Rebuild

- [ ] **Step 1:** Run full monorepo verification:
  - `pnpm --filter @bedrock-forge/shared build`
  - `pnpm --filter @bedrock-forge/api lint && pnpm --filter @bedrock-forge/api test && pnpm --filter @bedrock-forge/api build`
  - `pnpm --filter @bedrock-forge/worker lint && pnpm --filter @bedrock-forge/worker test && pnpm --filter @bedrock-forge/worker build`
  - `pnpm --filter @bedrock-forge/web lint && pnpm --filter @bedrock-forge/web test && pnpm --filter @bedrock-forge/web build`
- [ ] **Step 2:** Rebuild & restart local `web` and `forge` Docker containers if requested so `http://localhost:3002` reflects Phase 3 cleanly.
