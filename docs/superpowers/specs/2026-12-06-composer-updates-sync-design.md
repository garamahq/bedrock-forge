# Composer-First Updates Sync (WordPress Core, Plugins & Themes) — Design Spec

**Date:** 2026-12-06  
**Scope:** Phase 3 of Sync Modernization — Bedrock-native version comparison and selective or full-lockfile Composer updates promotion between environments (`Source` -> `Target`).

---

## 1. Intent & Why

Currently, Bedrock Forge's `Sync` tab only supports `database`, full `files`, or `both` (`SyncPushPayloadSchema`), while `wp:core-update` runs raw `wp core update` directly into `web/wp` without updating `composer.json` or `composer.lock`. On Bedrock sites managed by Composer, that workflow creates two problems:
1. Raw `files` sync pushes unrelated changes across the entire site root instead of promoting tested updates cleanly.
2. Updating WP Core outside Composer drifts from `composer.lock`, so a future `composer install` silently downgrades WordPress Core back to the locked version.

This feature introduces a dedicated **Updates Sync** workflow inside the **Sync** tab tailored for Bedrock environments:
- Live **side-by-side comparison table** between `Source` and `Target` covering **WordPress Core**, **Plugins**, and **Themes** (showing whether each item is managed via Composer `require`, `extra.monorepo-sources`, or custom/GitHub files on disk).
- **Complete user freedom**: promote **everything** (full `composer.json` + `composer.lock` lockfile promotion + custom extensions), or selectively pick **WordPress Core**, **all plugins**, **all themes**, or **individual rows** from the comparison table.
- **Deterministic Composer execution + Automatic Rollback**: snapshots `composer.json`, `composer.lock`, and affected custom extension folders before modifying the target, runs `wp core update-db --skip-plugins` when Core changes, verifies live site HTTP health (`checkSiteHealth`), and automatically rolls back on failure.

---

## 2. Approaches Considered

| Approach | How it works | Trade-offs | Verdict |
| :--- | :--- | :--- | :--- |
| **A. File-level `rsync` of `web/wp`, `plugins/`, `themes/`** | Copies updated folders over SSH directly between servers. | Leaves `composer.json` and `composer.lock` out of sync on Target; subsequent deploys revert versions; breaks `vendor/` autoload compatibility. | Rejected — incompatible with Bedrock Composer workflow. |
| **B. Always force full `composer.lock` copy (`All or Nothing`)** | Copies `composer.json` + `composer.lock` from Source to Target and runs `composer install`. | Deterministic, 100% parity, but denies users the ability to promote only Core, only Themes, or a single Plugin. | Too rigid alone; included as the **Full Lockfile** mode. |
| **C. Unified Composer + Selective Extension Promotion (Recommended)** | Probes live Core/Plugins/Themes + `composer.json`/`composer.lock` on both envs; offers **both** Full Lockfile Sync (`composer install`) and Selective Promotion (`composer update <selected>` pinned to Source's locked version + selective `rsync` for non-Composer GitHub/custom extensions), plus snapshots & health-check rollback. | Supports exact Staging parity for full releases AND granular freedom (Core / Themes / Plugins / All / Selected), while keeping `composer.json`/`lock` authoritative on Bedrock. | **Selected** |

---

## 3. Architecture & Data Contracts

### 3.1 Shared Contracts (`packages/shared`)
- Add `JOB_TYPES.SYNC_UPDATES: "sync:updates"` in `packages/shared/src/queues.ts`.
- Add Zod schemas & TypeScript types in `packages/shared/src/types.ts`:
  - `UpdatesSyncModeSchema`: `z.enum(["lockfile", "selective"])`
  - `ExtensionManagementSchema`: `z.enum(["composer", "monorepo", "custom"])`
  - `VersionDiffStatusSchema`: `z.enum(["match", "source_newer", "target_newer", "source_only", "target_only", "differs"])`
  - `UpdatesCompareItemSchema` (represents one Core, Plugin, or Theme row with `kind`, `slug`, `name`, `packageName`, `management`, `sourceVersion`, `targetVersion`, `sourceConstraint`, `targetConstraint`, `sourceLockedVersion`, `targetLockedVersion`, `status`, `selectable`, `syncAction`)
  - `UpdatesCompareResponseSchema` (source/target env summaries, `sourceIsBedrock`, `targetIsBedrock`, `composerLockInSync`, `core`, `plugins`, `themes`, `warnings`)
  - `SyncUpdatesPayloadSchema` (`sourceEnvironmentId`, `targetEnvironmentId`, `jobExecutionId`, `mode`, `includeCore`, `pluginSlugs`, `themeSlugs`, `syncMonorepoSources`, `skipSafetyBackup`, `removeTargetOnly?` defaulting to `false`)
- Also add `Updates` support inside `PreflightOperationSchema` or dedicated validation in `SyncController`.

### 3.2 Remote Inspection Probe (`apps/worker/scripts/updates-compare.php` + API/Service)
- Read-only PHP probe script `apps/worker/scripts/updates-compare.php --docroot=<path>`:
  1. Locates `composer.json` and `composer.lock` (`$docroot` or `dirname($docroot)`).
  2. Parses `roots/wordpress` (or `type === "wordpress-core"` package in `composer.lock`), `composer.json` `require`, `repositories`, `extra.monorepo-sources` / `extra.repo-fetcher-sources`, and `composer.lock` installed packages.
  3. Reads live WordPress Core version from `web/wp/wp-includes/version.php` (or `wp-includes/version.php`).
  4. Scans `web/app/plugins/` and `web/app/themes/` headers (`Name`, `Version`, `Author`) and merges them with Composer package metadata so even standalone/GitHub plugins & themes appear in the comparison table with `management: "custom"`.
  5. Outputs deterministic JSON without touching disk or DB.
- API endpoint `POST /sync/updates/compare` (`SyncController` -> `SyncUpdatesService`):
  - Enforces `@Roles(ROLES.MANAGER)`, validates distinct environments in the project (not archived), runs the read-only probe in parallel on Source & Target via `ServersService` / `createRemoteExecutor`, normalizes & diffs Core, Plugins, and Themes cleanly, and returns `UpdatesCompareResponse`.

### 3.3 Promotion Execution (`SyncProcessor` + `SyncUpdatesService` + `apps/worker/scripts/composer-updates-sync.php`)
- API endpoint `POST /sync/updates/push` (`SyncController` -> `SyncService.enqueueUpdatesSync`):
  - Checks distinct environments, non-archived project, `assertCanSkipSafetyBackup` (Admin-only when `includeCore || mode === "lockfile"` requires DB safety backup for `core update-db`), validates Google Drive folder when Core may change and `!skipSafetyBackup`, and acquires atomic DB execution via `SyncRepository.createJobExecutionIfIdle`.
- Worker execution (`QUEUES.SYNC` / `JOB_TYPES.SYNC_UPDATES`):
  1. Acquires Redis per-env lock (`acquireEnvLock`) on `targetEnvironmentId`.
  2. Records pre-sync site health baseline (`checkSiteHealth(targetEnv.url)`).
  3. Verifies both Source and Target are Bedrock projects (`composer.json` present).
  4. Takes Target DB safety backup if Core is included in the promotion (unless `skipSafetyBackup=true`).
  5. Creates a Target rollback snapshot (`/tmp/bf_updates_snapshot_<jobToken>`): saves `composer.json`, `composer.lock`, `web/wp`, and copies of any targeted custom extension directories / `vendor` metadata.
  6. Executes promotion:
     - **`mode: "lockfile"`**: Copies Source's `composer.json` and `composer.lock` to Target (atomically staged), runs `composer install --no-dev --no-interaction --prefer-dist --optimize-autoloader`, plus syncs any explicitly selected non-Composer custom plugins/themes via selective directory transfer.
     - **`mode: "selective"`**:
       - Uses `composer-updates-sync.php` on Target to merge ONLY the selected Composer packages (`roots/wordpress`, selected `wpackagist-plugin/*`, `wpackagist-theme/*`, or VCS packages from Source's `composer.json`), adds missing matching `repositories` entries from Source if needed, pins exact Source `composer.lock` version/reference when matching Staging parity, updates `extra.monorepo-sources` / `repo-fetcher-sources` for selected monorepo items, and runs `composer update <selected-pkgs> --with-dependencies --minimal-changes --no-interaction --prefer-dist --optimize-autoloader`.
       - For any selected `management === "custom"` plugins or themes, transfers ONLY those specific subdirectories (`<contentPath>/plugins/<slug>` or `<contentPath>/themes/<slug>`) from Source to Target (`rsync -rlptD --delete` or `tar` relay fallback).
  7. Runs `wp core update-db --skip-plugins` if WordPress Core was included/changed, runs `wp cache flush` (best-effort), and applies `fixCyberPanelOwnership` on updated paths.
  8. Runs post-sync `checkSiteHealth(targetEnv.url)`. If Composer failed, file transfer failed, or `checkSiteHealth` fails, automatically restores `composer.json`, `composer.lock`, runs `composer install --no-dev --no-interaction`, restores backed-up custom directories, and fails the execution with the exact root error + rollback status.
  9. Enqueues background `PLUGIN_SCAN_RUN` & `THEME_SCAN_RUN` jobs for Target so Forge's database reflects updated versions immediately, and cleans up `/tmp/bf_updates_snapshot_<jobToken>`.

### 3.4 `wp:core-update` Alignment for Bedrock
- In `WpActionsProcessor.processCoreUpdate` (`apps/worker/src/processors/wp-actions/wp-actions.processor.ts`):
  - Probe whether `composer.json` exists and declares `roots/wordpress`.
  - When Bedrock (`roots/wordpress` managed by Composer), update via Composer (`composer update roots/wordpress --with-all-dependencies` + rollback on failure) before running `wp core update-db --skip-plugins` & `checkSiteHealth`, keeping `composer.json`/`composer.lock` authoritative!

### 3.5 Frontend UI (`apps/web/src/pages/project-detail/sync/`)
- Add an **Updates (Composer)** mode inside `SyncTab` / `PushPanel` (or clean mode switcher: `Data & Files Sync` vs `Updates Sync (Core · Plugins · Themes)`):
  - Source & Target selectors + **"Compare Versions"** button (`POST /sync/updates/compare`).
  - Summary KPI strip showing count of updates available (`Core`, `Plugins`, `Themes`) and `Composer Lock` sync status.
  - Mode & Quick Action controls:
    - **Promote Full Composer Lock (All Composer packages — exact Staging match)**
    - **Selective Picks** with quick filter tabs (`All`, `Updates Available`, `Core`, `Plugins`, `Themes`) and quick selection buttons (`Select Updates Only`, `All Plugins`, `All Themes`, `All Items`, `Clear`).
  - **Comparison Table**: Item name/slug, Kind badge (`Core` / `Plugin` / `Theme`), Source badge (`Composer` / `Monorepo` / `GitHub/Custom`), Source Version (+ constraint), Target Version (+ constraint), Diff Status badge, Checkbox.
  - Guarded Confirmation Dialog detailing exact changes (`Core update + update-db`, `N plugins`, `M themes`) + optional admin-only safety backup skip when Core changes + `JobProgressPanel` with live WebSocket progress and Cancel action.

---

## 4. Security & Reliability Boundaries
- Strict slug validation (`/^[a-z0-9][a-z0-9._-]*$/i`) and package validation (`/^[a-z0-9_-]+\/[a-z0-9_-]+$/`) on both API DTOs, Zod schemas, Worker, and PHP scripts — zero path traversal or shell injection.
- Never allow deleting Target-only extensions automatically unless explicitly requested (`removeTargetOnly` stays `false` by default).
- Never modify `.env`, `wp-config.php`, `.htaccess`, `uploads/`, or content DB tables (only `wp core update-db` runs when Core updates).
- Per-environment Redis lock (`acquireEnvLock`) + Postgres advisory lock (`createJobExecutionIfIdle`) prevent concurrent mutations.
