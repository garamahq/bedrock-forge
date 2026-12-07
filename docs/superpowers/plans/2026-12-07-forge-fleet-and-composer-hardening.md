# Forge Fleet & Composer Hardening Implementation Plan

> **For agentic workers:** Execute the plan task by task using the host tools. Steps use checkbox (`- [ ]`) syntax for tracking. Delegate only when requested by the user or required by applicable host instructions.

**Goal:** Eliminate the root causes behind `wp:core-update` / `sync:updates` failures (`curl error 6` on dead `packeton.lamah.ly`, `composer.lock` drift, destructive rollbacks, plain-PHP CLI usage without `curl`/`mysqli`) and remediate all 37 Bedrock Forge environments across all 4 servers.

**Architecture:** Harden Forge's shared Composer/PHP runtime layer in `apps/worker` and `apps/api` so every Composer and WP-CLI caller uses site-matched `lsphp` (`curl`/`zip`/`mysqli`), preserves JSON formatting, blocks or diagnoses unreachable repositories before mutation, never downgrades drifted disk files during no-op rollbacks, and detects disk-vs-lockfile drift preflight. Pair the code changes with a safe, opt-in per-environment Composer lockfile/repository alignment runbook and clean up misclassified environments (`strade.ly`, `store.toobaco.ly`, staging tags, Google Drive folders).

**Tech Stack:** NestJS (API & BullMQ Worker), PHP 7.4–8.5 remote helper scripts, Composer 2, React + TanStack Query, Prisma/PostgreSQL, Jest + Vitest.

**Audit Evidence:** Read-only inspection performed on `2026-12-07` across Forge PostgreSQL (23 projects with 37 environments across 4 servers), direct SSH inspection of 29 site directories across `Lamah Clients` (`78.46.41.81`), `Lamah Staging` (`138.199.151.80`), and `Strade & Toobaco` (`159.69.93.64`), plus DB telemetry for `Lamah Internal` (`46.224.201.233`, where direct local SSH lacked an authorized key).

---

## Live Fleet Audit Findings Summary (37 Environments)

### Critical Issues Affecting Multiple Projects

1. **Decommissioned `https://packeton.lamah.ly` Repository (Immediate Blocker)**
   - **DNS & Origin:** `packeton.lamah.ly` has no DNS records (`dig +short` empty; failed with `HTTP/2 522` in June 2026 and now `curl error 6: Could not resolve host`).
   - **Active blocker in `composer.json` (`repositories`) — 9 Forge environments** (plus unregistered `superdev.ca`, `mg-old.staging.ly`):
     - Production (`Lamah Clients`): `alnosd.org` (`eid=20`), `e-naas.co.uk` (`eid=23`), `elegant.com.ly` (`eid=22`), `sahem.ly` (`eid=31`).
     - Staging (`Lamah Staging`): `alnosd.staging.ly` (`eid=24`), `elegant.staging.ly` (`eid=25`), `hyundai.staging.ly` (`eid=40`), `mg.staging.ly` (`eid=4`), `sahem.staging.ly` (`eid=33`).
   - **Locked `packeton.lamah.ly/zipball/lamah/*` dependencies in `composer.lock` — 15 Forge environments:**
     - `alnosd.org`, `e-naas.co.uk`, `elegant.com.ly`, `quranlibya.com`, `riad.ly`, `sahem.ly`, `alnosd.staging.ly`, `ct.staging.ly`, `e-naas.staging.ly`, `elegant.staging.ly`, `hyundai.staging.ly`, `mg.staging.ly`, `quranlibya.staging.ly`, `sahem.staging.ly`, `stage.riad.ly`.
     - Affected commercial/internal packages: `lamah/divi`, `lamah/divi-responsive-helper`, `lamah/saga`, `lamah/saga_core`, `lamah/revslider`, `lamah/woodmart`, `lamah/woodmart-core`, `lamah/cost-of-goods-for-woocommerce-pro`, `lamah/wpforms`, `lamah/certificate-generation`, `lamah/xprocal`, `lamah/woo-update-manager`.
     - **Inferred from Forge DB scans on `Lamah Internal` (`46.224.201.233`):** `ct.lamah.com` (`eid=8`), `misrata.gov.ly` (`eid=6`), `fitness.lamah.com` (`eid=7`), `lamah.com` (`eid=9`), `misaha.lamah.com` (`eid=10`), `blogs.lamah.com` (`eid=28`), `rd.lamah.com` (`eid=29`), `ursanad.com` (`eid=30`) mirror the staging counterparts and likely carry several of the same `packeton.lamah.ly` / `lamah/*` references.
   - **Why partial workarounds aren't enough:** Removing `packeton.lamah.ly` from `repositories` temporarily (as `composer-manager.php` does) lets `wpackagist-plugin/*` updates run while existing `lamah/*` directories remain on disk, **but** any `--with-all-dependencies`, fresh `composer install`, or update touching a `lamah/*` package will fail because no reachable repository provides those packages anymore.

2. **`composer.json` vs `composer.lock` Drift (`exit 4` on `install --dry-run`, `exit 2` on `validate`)**
   - **5 Forge environments fail `composer install --dry-run` (`exit 4`) due to mismatched/missing locked packages:**
     - `riad.ly` (`eid=19`): **19 packages** out of sync (`woocommerce ^10.4` vs `9.4.2`, `elementor ^3.34` vs `3.25.10`, `contact-form-7 ^6.1` vs `5.9.8`, plus `simple-history`, `plutu-woocommerce` missing from lockfile).
     - `mg.staging.ly` (`eid=4`): 4 plugins in `composer.json` missing from lock (`classic-editor`, `divi-carousel-free`, `duplicate-page`, `enable-media-replace`). `composer.json` modified `2026-05-31`, `composer.lock` frozen at `2025-01-29`.
     - `misaha.staging.ly` (`eid=5`): `elementor ^3.35` vs `3.25.11` + 4 plugins missing from lock (`all-in-one-seo-pack`, `elementskit-lite`, `gutenkit-blocks-addon`, `metform`). `composer.lock` frozen at `2024-12-16`.
     - `craft-store.staging.ly` (`eid=26`): `easy-login-woocommerce ^3.2` vs `1.7`.
     - `strade.staging.ly` (`eid=48`): `enable-media-replace ^4.1` missing from lock. `composer.lock` frozen at `2024-11-17`.
   - **4 additional Forge environments fail `composer validate --no-check-publish` (`exit 2`, stale `content-hash`)** because `lamah/divi` / `packeton` edits were made directly in `composer.json` without regenerating `composer.lock`:
     - `quranlibya.com` (`eid=11`), `quranlibya.staging.ly` (`eid=12`), `elegant.com.ly` (`eid=22`), `elegant.staging.ly` (`eid=25`).
   - **Impact:** All **9** of these sites are blocked from using **Compare & Sync (`Updates`)** because `updates-compare.php` + `SyncUpdatesService.compareEnvironments` treat `composer validate` exit `2` as fatal HTTP `400`.

3. **Widespread "Shadow Updates" — Disk (`web/wp`, `web/app/plugins`) Ahead of `composer.lock`**
   - **17 of 27 accessible registered Bedrock sites** have `web/wp/wp-includes/version.php` newer than `composer.lock`'s `roots/wordpress` (`6.9`/`7.0.2`/`7.1.5` on disk vs `6.6.2`/`6.7.x` in `composer.lock`), **including production sites** `alnosd.org`, `elegant.com.ly`, `libyanheros.org`, `quranlibya.com`, `riad.ly`, `sahem.ly`.
   - **17 of 27 accessible registered Bedrock sites** also have plugins on disk newer than `composer.lock` (e.g. `riad.ly`: 24 plugins drifted; `stage.riad.ly`: 16; `sahem.ly`: 14; `sahem.staging.ly`: 13; `alnosd.staging.ly` & `craft-store.staging.ly`: 8; `alnosd.org` & `fitness.staging.ly`: 7; `e-naas.co.uk`: 6).
   - **Live incident proof on Production (`https://e-naas.co.uk`, `eid=23`, job `48478`):** Before `48478`, `e-naas.co.uk` had WP `6.9` on disk (`db_version=60717`) and `6.7.1` in `composer.lock`. When `apply-selective` failed at repository load (`curl error 6`), `SyncUpdatesService.runRollback` called `--action=restore` without `--skip-install=1`. `composer install` reinstalled `roots/wordpress 6.7.1` (`Birth: 2026-12-07 14:19:46`), silently downgrading production WP Core files from `6.9` to `6.7.1` while `db_version` stayed `60717`!

4. **PHP Binary / Extension & Platform Constraints**
   - `/usr/bin/php` on `Lamah Staging` (`8.3.6`) has **no `curl` and no `zip`**; `/usr/bin/php` on `Strade & Toobaco` (`8.1.2`) has **no `curl`**; `lsphp74` and `lsphp82` on `Lamah Clients` have **no `curl`**.
   - Several Forge code paths still invoke bare `php` or bare `wp` without resolving site `lsphp` (`PluginUpdateProcessor`, `WpActionsService` sync methods, `apps/api` `SyncUpdatesService.probeEnvironmentUpdates`, `PreflightService.probeEnvironment`).
   - All `27/27` inspected Bedrock sites lack `config.platform.php` in `composer.json`. Running Composer with `lsphp85` on `ct.staging.ly` already fails (`mpdf/mpdf v8.2.5` only allows up to `~8.4.0`).

5. **Environment Misconfiguration & Operational Hygiene**
   - `strade.ly` (`eid=52`) and `store.toobaco.ly` (`eid=53`) are **Next.js** applications (`package.json`, `server.js`, `.next`), not WordPress/Bedrock — WordPress backups (`backup.php`) fail looking for `DB_NAME`.
   - `hyundai.staging.ly` (`eid=40`) and `strade.staging.ly` (`eid=48`) are staging domains tagged `type='production'`, lack `google_drive_folder_id`, and have never had a `plugin_scan`.
   - `libyanheros.org`, `admin.strade.ly`, `admin.toobaco.ly`, `toobaco.ly` also have never had a `plugin_scan`.
   - `elegant.staging.ly` (`eid=25`) and `e-naas.staging.ly` (`eid=27`) use `http://` in Forge DB while servers redirect `301` to HTTPS.
   - `check_ssl` is `false` on `37/37` monitors; `0` scheduled backup/update/cleanup jobs are configured; `backup 279` (`misaha.lamah.com`) stayed `completed` while carrying a stale `rclone` error string; `e-naas.staging.ly/composer.json` got `0600` permissions; `mg.staging.ly` suffered 6 SSH channel `Unable to exec` / `Not connected` errors on `sync:push`.

---

## Global Constraints

- **No silent downgrades:** A failed Composer pre-check or network/DNS error before mutation must NEVER trigger `composer install` from a stale `composer.lock` on rollback.
- **No silent loss of custom packages:** Never permanently strip custom repositories (`packeton.lamah.ly`) or commercial `lamah/*` dependencies without explicit user confirmation or migrating them to an active source (`satusdev/monorepo-fetcher` / private VCS / artifact ZIPs).
- **Preserve JSON & permissions:** Every script writing `composer.json` must use pretty JSON (`2`-space / `JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE` + trailing newline) and restore site file permissions (`0644`, site `uid:gid`).
- **PHP interpreter consistency:** All remote Composer and WP-CLI execution (both queued worker jobs and synchronous API actions) must prefer the site's vhost `lsphp` binary with `curl` + `zip` + `mysqli`, or check `composer.json` `config.platform.php` before falling back to highest `lsphpXX`.
- **Architecture adherence:** Follow Controller -> Service -> Repository in `apps/api`, `QUEUES`/`JOB_TYPES`/Zod schemas in `packages/shared`, strict TypeScript (no `any`), and `@Roles(ROLES.ADMIN)` / `@Roles(ROLES.MANAGER)` guards on all mutating routes.

## Review Focus

- **No-op failure triggers destructive rollback:** When `apply-selective` or `apply-lockfile` fails during repository loading (`exit 100` / DNS error) or solver resolution before touching `vendor/` or `web/wp`, `--action=restore` runs `composer install` on stale `composer.lock` and downgrades production WordPress files while the DB remains at a newer `db_version`.
- **Line-wrapped Composer DNS/network error messages:** Composer wraps output at ~78 characters (`Cou\nld not resolve host: packeton.lamah.ly`), breaking naive single-line regex matchers in `composer-manager.php` and `error-explanation.tsx`.
- **False validation blockers in `Compare & Sync`:** `composer validate` returns exit code `2` whenever `composer.json`'s `content-hash` doesn't match `composer.lock` (even if `composer.json` syntax is valid and `sync:updates` is the exact tool intended to update them).
- **Duplicate concurrent `wp:core-update` submissions:** Clicking Update or submitting twice within seconds (`48473` & `48474`) queues duplicate mutating jobs; when `StepTracker.complete({ executionLog })` overwrites the array log, intermediate steps vanish.
- **Wrong PHP binary (`lsphp85` vs `lsphp83`, or `/usr/bin/php` without `curl`/`zip`):** Using `lsphp85` on a `lsphp83` site breaks packages like `mpdf/mpdf v8.2.5`, while using `/usr/bin/php` fails Composer downloads or WP-CLI DB access (`mysqli`).

---

### Task 1: Safe Rollback & Composer Preflight/DNS Guard in `sync:updates` and `wp:core-update`

**Files:**
- Modify: `apps/worker/src/processors/sync/services/sync-updates.service.ts:133-345,675-695`
- Modify: `apps/worker/scripts/composer-updates-sync.php:23-98,304-337,390-448`
- Modify: `apps/worker/src/processors/wp-actions/wp-actions.processor.ts:721-935`
- Modify: `apps/worker/scripts/composer-manager.php:310-376`
- Modify: `apps/worker/scripts/updates-compare.php:38-89,392-437`
- Modify: `apps/api/src/modules/sync/sync-updates.service.ts:173-225,316-346`
- Test: `apps/worker/src/processors/sync/services/sync-updates.service.spec.ts`
- Test: `apps/worker/src/scripts/updates-sync-scripts.spec.ts`
- Test: `apps/worker/src/processors/wp-actions/wp-actions.processor.spec.ts`

**Interfaces:**
- Consumes: `SyncUpdatesPayloadSchema`, `StepTracker`, `WpCliBuilder`.
- Produces:
  - Structured error codes `COMPOSER_REPO_UNREACHABLE` and `COMPOSER_INSTALL_SKIPPED_NOOP` in `composer-updates-sync.php` / `SyncUpdatesService`.
  - Split validation fields in `updates-compare.php` (`lockfile_in_sync: boolean`, `schema_valid: boolean`, `unreachable_repos: string[]`, `disk_vs_lock_drifts: ...`).
  - `runRollback(reason, composerMutated)` parameter in `SyncUpdatesService` so `--skip-install=1` is passed when Composer failed before modifying installed packages.

- [ ] **Step 1: Write failing tests for safe rollback and line-wrapped DNS detection**
  - In `apps/worker/src/processors/sync/services/sync-updates.service.spec.ts`: assert that when `apply-selective` exits non-zero with `"Loading composer repositories with package information\n...\nCould not resolve host: packeton.lamah.ly"` (`COMPOSER_REPO_UNREACHABLE` / pre-install failure), `runRollback` passes `--skip-install=1` to `composer-updates-sync.php --action=restore` and never executes `composer install`.
  - In `apps/worker/src/scripts/updates-sync-scripts.spec.ts`: assert that `composer-updates-sync.php --action=apply-selective` classifies `exit 100` + `curl error 6` as `COMPOSER_REPO_UNREACHABLE` with the unwrapped failing host, and does NOT treat `composer validate` exit `2` (lockfile content-hash drift) as a hard fatal block when running `apply-selective` / `apply-lockfile` (`exit >= 3` or schema errors remain fatal).
  - In `apps/worker/src/processors/wp-actions/wp-actions.processor.spec.ts`: assert that `wp:core-update` writes pretty-printed `composer.json` (`JSON.stringify(..., null, 2) + "\n"`), preserves `0644` / site ownership, detects unreachable repository hosts (`curl error 6` / `HTTP/2 522`) with an actionable message naming the dead host, and preserves intermediate `execution_log` steps rather than clobbering the array on `tracker.complete()`.

- [ ] **Step 2: Run unit tests to verify they fail**
  - Run: `pnpm --filter @bedrock-forge/worker test -- sync-updates.service.spec updates-sync-scripts.spec wp-actions.processor.spec`
  - Expected: FAIL on new assertions.

- [ ] **Step 3: Implement shared Composer safety fixes across worker & PHP scripts**
  1. In `apps/worker/scripts/updates-compare.php`:
     - Distinguish **JSON/schema errors** (fatal: `json_valid === false` or `composer validate` `code >= 3` or `"require"/"repositories"` structural errors) from **lockfile out-of-date** (`code === 2` with `# Lock file errors` — return `lockfile_out_of_date: true` as a non-fatal warning, NOT `composer_valid: false`, so Compare & Sync works on `quranlibya`, `elegant`, `mg`, `misaha`, `craft-store`, `riad`, `strade`!).
     - Probe each non-standard repository host via DNS (`gethostbyname` / `dns_get_record`) and report `unreachable_repositories: string[]` + `disk_vs_lock_drifts` (comparing `wp_version` and disk plugin versions vs `composer.lock`!).
  2. In `apps/api/src/modules/sync/sync-updates.service.ts`:
     - Surface `unreachable_repositories` and `disk_vs_lock_drifts` warnings cleanly in `UpdatesCompareResponse` (also allow `probeEnvironmentUpdates` to use site `lsphp` instead of plain `php`).
  3. In `apps/worker/scripts/composer-updates-sync.php`:
     - Relax `validateComposerManifestFile($runCliValidate)` so `code === 2` (`lock file is not up to date`) only warns instead of aborting `apply-selective`, while `code >= 3` or invalid JSON still bails.
     - Normalize whitespace/newlines in Composer output before regex matching (`preg_replace('/\r?\n/', ' ', ...)` or unwrap `curl error 6` / `Could not resolve host`) and emit structured JSON with `code: 'COMPOSER_REPO_UNREACHABLE'` + failing `host` + whether `vendor/web` was untouched (`mutated: false`).
     - Optionally accept `--ignore-unreachable-repos=1` (explicit user opt-in only, **never silent**, for promoting `wpackagist-plugin/*` / `roots/wordpress` on sites with a dead custom repo while warning that custom packages from that host cannot be updated) and preserve `chmod 0644` + `uid:gid` on `composer.json`/`composer.lock`.
  4. In `apps/worker/src/processors/sync/services/sync-updates.service.ts`:
     - Track `composerFilesMutated` (false if `apply-selective`/`apply-lockfile` failed cleanly and JSON stdout indicates pre-install repository/solver failure where `composer-updates-sync.php` already restored `composer.json`/`composer.lock`). Pass `--skip-install=1` to `--action=restore` whenever `composerFilesMutated === false` so production WordPress Core & plugins on disk are **never downgraded** by a failed DNS/repo/solver pre-check.
  5. In `apps/worker/scripts/composer-manager.php`:
     - Fix `runComposer` line `322` regex by collapsing line-wrapped curl lines (`Cou\nld not resolve host`) so `$failedHost` captures reliably.
     - Record any unreachable repo bypass warning clearly and verify permissions on `composer.json` stay readable (`0644` if site originally had `0644`).
  6. In `apps/worker/src/processors/wp-actions/wp-actions.processor.ts`:
     - Write `composer.json` via `JSON.stringify(parsedComposer, null, 2) + "\n"` (or preserve original indentation) and restore original file mode/ownership; inspect `composer.json` non-wpackagist `repositories` via DNS/HEAD before/on failure and throw an explicit error naming the unreachable repository (`e.g. packeton.lamah.ly`) + recommending cleanup/migration.
     - Fix `tracker.complete({ ... })`: store structured WP Core result in a log entry (`await tracker.track(...)`) before `await tracker.complete()` instead of overwriting `execution_log` with a plain object.

- [ ] **Step 4: Run tests to verify they pass**
  - Run: `pnpm --filter @bedrock-forge/worker test && pnpm --filter @bedrock-forge/api test -- sync-updates.service.spec`
  - Expected: PASS.

- [ ] **Step 5: Commit**
  - `git commit -m "fix(sync,wp-actions): prevent destructive no-op rollback and handle unreachable repos"`

---

### Task 2: Unify PHP/`lsphp` Resolution & Environment Support (`PluginUpdateProcessor`, `WpActionsService`, `PreflightService`)

**Files:**
- Modify: `apps/worker/src/utils/processor-utils.ts:351-498`
- Modify: `apps/worker/src/processors/plugin-update/plugin-update.processor.ts:238-305`
- Modify: `apps/worker/src/processors/wp-actions/wp-actions.processor.ts:911-935`
- Modify: `apps/api/src/modules/wp-actions/wp-actions.service.ts:142-400`
- Modify: `apps/api/src/modules/sync/preflight.service.ts:309-497`
- Test: `apps/worker/src/utils/processor-utils.spec.ts` (or nearest spec)
- Test: `apps/api/src/modules/sync/preflight.service.spec.ts`

**Interfaces:**
- Consumes: `discoverSiteLsphpCandidates`, `resolveSitePhpBinary`, `WpCliBuilder`.
- Produces:
  - `resolveComposerPhpBinary(executor, docroot)` requiring `["json", "curl", "zip"]` and checking `composer.json` `config.platform.php` / `require.php` so `lsphp83` site never unexpectedly jumps to `lsphp85`.
  - Shared `PreflightService` checks for `sync:updates` & `wp:core-update` (unreachable repos, `composer.lock` vs disk drift, `git -c safe.directory='*'`, non-WordPress project guard).

- [ ] **Step 1: Write failing tests for PHP/extension resolution and Preflight checks**
  - Test that `resolveSitePhpBinary` supports `"curl"` and `"zip"` requirements and honors the site's `vhost.conf` `lsphp` version before falling back to highest `lsphp*` when a package or `composer.json` constrains PHP (prevents `ct.staging.ly` `lsphp85` vs `mpdf` failure).
  - Test `PreflightService` flags unreachable `composer.json` repositories as `block` (with clear guidance), warns on disk-vs-lockfile drift (`diskVersion !== lockVersion`), and uses `git -c safe.directory='*'` instead of hiding dubious ownership errors.

- [ ] **Step 2: Run tests to verify they fail**
  - Run: `pnpm --filter @bedrock-forge/worker test && pnpm --filter @bedrock-forge/api test -- preflight.service.spec`
  - Expected: FAIL on new assertions.

- [ ] **Step 3: Implement unified `lsphp` + Composer/WP-CLI resolution across Worker & API**
  1. Extend `PhpExtensionRequirement` in `apps/worker/src/utils/processor-utils.ts` with `"curl" | "zip"`, and update `discoverSiteLsphpCandidates` + `resolveSitePhpBinary` so Composer callers request `["json", "curl", "zip"]` and WP-CLI callers request `["json", "mysqli"]`.
  2. Update `PluginUpdateProcessor` (`plugin-update.processor.ts:241,297`) to run `composer-manager.php` with `resolveSitePhpBinary(executor, env.root_path, ["json", "curl", "zip"])` instead of bare `php`.
  3. Update `WpActionsProcessor.resolveComposerInvocation` to use `resolveSitePhpBinary` when choosing the PHP binary for `composer`.
  4. Update `WpActionsService` (`apps/api/src/modules/wp-actions/wp-actions.service.ts`) so synchronous actions (`getDebugStatus`, `getLogs`, `getCron`, `getMaintenanceStatus`, `runCli`, `runSearchReplace`, `exportDb`) resolve site `lsphp` + `sudo -u <owner>` rather than bare `php` and bare `wp --allow-root`.
  5. Enhance `PreflightService` (`apps/api/src/modules/sync/preflight.service.ts`) to:
     - Pass `-c safe.directory='*'` to `git` probe.
     - Check DNS/reachability of custom `repositories` in `composer.json`, check `lsphp` + `curl`/`zip` availability, and warn cleanly if disk Core/plugins are ahead of `composer.lock`.
     - Check whether `env.root_path` is a non-WordPress project (e.g. `package.json` + no `wp-config.php`/`composer.json`) so Next.js sites don't enter WP backup/sync flows without warning.

- [ ] **Step 4: Run tests to verify they pass**
  - Run: `pnpm --filter @bedrock-forge/worker test && pnpm --filter @bedrock-forge/api test`
  - Expected: PASS.

- [ ] **Step 5: Commit**
  - `git commit -m "fix(worker,api): use site lsphp with curl/zip/mysqli everywhere and harden preflight"`

---

### Task 3: UI, Concurrency Guard & Clear Diagnostics for Users (`WpCoreTab`, `UpdatesSyncPanel`, `ErrorExplanation`, `JobOrchestrator`)

**Files:**
- Modify: `apps/api/src/modules/wp-actions/wp-actions.service.ts:99-118`
- Modify: `apps/api/src/modules/job-executions/job-executions.repository.ts` (active job dedupe helper if missing)
- Modify: `apps/web/src/lib/error-explanation.tsx:160-210`
- Modify: `apps/web/src/pages/project-detail/WpCoreTab.tsx:544-575`
- Modify: `apps/web/src/pages/project-detail/sync/components/UpdatesSyncPanel.tsx`
- Modify: `apps/web/src/pages/project-detail/sync/components/VersionCompareTable.tsx`
- Test: `apps/api/src/modules/wp-actions/wp-actions.service.spec.ts`
- Test: `apps/web/src/pages/project-detail/WpCoreTab.spec.tsx`
- Test: `apps/web/src/lib/error-explanation.spec.ts` (or nearest web spec)

**Interfaces:**
- Consumes: `parseErrorExplanation`, `UpdatesCompareResponse`.
- Produces:
  - `409 ConflictException` when queueing duplicate `wp:core-update` while one is already `queued` or `active` on the same `environmentId`.
  - User-friendly error rules in `error-explanation.tsx` for unreachable Composer host (`curl error 6` / `Could not resolve host` / `HTTP/2 522`) and disk-vs-lockfile drift warnings in `UpdatesSyncPanel` / `WpCoreTab`.

- [ ] **Step 1: Write failing tests for duplicate job guard and DNS error explanations**
  - In `apps/api/src/modules/wp-actions/wp-actions.service.spec.ts`: assert `enqueueCoreUpdate` throws `ConflictException` when an active/queued `wp:core-update` job already exists for that environment.
  - In `apps/web/src/lib/error-explanation.spec.ts`: assert `"curl error 6 while downloading https://packeton.lamah.ly/packages.json: Could not resolve host: packeton.lamah.ly"` produces a clear "Why" explaining that the configured Composer repository host (`packeton.lamah.ly`) is unreachable/decommissioned and actionable remediation steps.

- [ ] **Step 2: Run tests to verify they fail**
  - Run: `pnpm --filter @bedrock-forge/api test -- wp-actions.service.spec && pnpm --filter @bedrock-forge/web test`
  - Expected: FAIL on new tests.

- [ ] **Step 3: Implement API duplicate guard & frontend diagnostics**
  1. Add active-job conflict check in `WpActionsService.enqueueCoreUpdate` (and reuse repo helper) returning `ConflictException` if a `wp:core-update` is already `queued`/`active` for `envId`.
  2. Add DNS / HTTP 522 / unreachable Composer repository explanation rule + missing PHP `curl`/`zip` extension rule to `apps/web/src/lib/error-explanation.tsx` (handling line-wrapped text cleanly).
  3. In `WpCoreTab.tsx` & `UpdatesSyncPanel.tsx`:
     - Show warning banner when `disk_version !== lockfile_version` or when `composer.json` contains unreachable repositories (naming the exact host like `packeton.lamah.ly` and any `lamah/*` packages tied to it).
     - Fix `backup.processor.ts` so `error_message` on a `backup` record is cleared (`null`) when a backup subsequently completes (`status = 'completed'`), preventing stale error strings like `misaha.lamah.com` backup `#279`.

- [ ] **Step 4: Run tests to verify they pass**
  - Run: `pnpm --filter @bedrock-forge/api test && pnpm --filter @bedrock-forge/web test`
  - Expected: PASS.

- [ ] **Step 5: Commit**
  - `git commit -m "feat(ui,api): add duplicate core-update guard, DNS error guidance, and drift banners"`

---

### Task 4: Project Classification & Monitoring Reliability (`strade.ly`, `store.toobaco.ly`, SSL/HTTP URLs, SSH Pool)

**Files:**
- Modify: `prisma/schema.prisma` (optional `Environment.stack_type` / `wordpress` | `nextjs` | `static` or non-WP flag if approved; else skip WP backup/scan gracefully)
- Modify: `apps/worker/src/processors/backup/backup.processor.ts` & `packages/remote-executor/src/remote-executor.service.ts`
- Test: `apps/worker/src/processors/backup/backup.processor.spec.ts`
- Test: `packages/remote-executor/src/__tests__/remote-executor.service.spec.ts` (or nearest spec)

- [ ] **Step 1: Inspect & decide on non-WordPress project handling**
  - Confirm with user whether `strade.ly` (`eid=52`) and `store.toobaco.ly` (`eid=53`) should be archived/removed from WP backups, supported as Node/Next.js file+external backups (files-only without `DB_NAME`), or given an environment `app_type` (`wordpress` vs `node`/`custom`).
- [ ] **Step 2: Harden `RemoteExecutorService` channel retry on `Unable to exec`**
  - Verify `isRetryableChannelError` in `packages/remote-executor/src/remote-executor.service.ts` destroys the poisoned pooled SSH socket and retries with a fresh connection on `"Unable to exec"` / `"Not connected"` (addressing `mg.staging.ly`'s 6 `sync:push` failures).
- [ ] **Step 3: Fix `backup.processor.ts` stale `error_message` clearing on success & verify tests pass.**

---

### Task 5: Operational Fleet Remediation Runbook (Staging First, Then Production — User Approval Required Before Execution)

> **Important:** Per user instructions, NO live site files or DB rows were modified during this audit. Execute the steps below ONLY after reviewing and approving each group. Always verify backups first.

1. **Immediate Fix for `https://e-naas.co.uk` (`eid=23`, Production) after `48478`:**
   - Verify DB (`db_version=60717`, WP 6.9) vs disk (`web/wp` currently `6.7.1` from rollback) using read-only checks.
   - Re-align `e-naas.co.uk`: decide between updating `e-naas.co.uk` cleanly to WP `6.9.12` / `7.1.5` (matching or ahead of `db_version=60717`) and replacing/removing `packeton.lamah.ly`!

2. **Decommissioned `packeton.lamah.ly` & `lamah/*` Commercial Package Strategy (Affects 15+ environments across Clients, Staging, and likely Internal):**
   - **Option A (Recommended — Private GitHub + Forge Custom Catalog / `satusdev/monorepo-fetcher`):** Host maintained ZIP/git repos for shared commercial/internal packages (`divi`, `woodmart`, `revslider`, `wpforms`, `saga`, `certificate-generation`, `xprocal`, etc.) in your GitHub org, register them in Forge Settings -> Custom GitHub Plugins, remove `packeton.lamah.ly` from `composer.json` `repositories`, and link/deploy them cleanly (or replace `lamah/*` entries in `composer.json`).
   - **Option B (Manual Management):** Remove `packeton.lamah.ly` + `lamah/*` from `composer.json` AND run `composer update --lock` (so the `lamah/*` folders in `web/app/plugins` / `web/app/themes` become unmanaged/manual — note: removing from `composer.json` followed by `composer update` WOULD DELETE `web/app/themes/saga` or `divi` unless moved/backed up first or removed cleanly!). **Never just delete `lamah/*` from `composer.json` and run `composer update` in-place without backing up the plugin/theme folder first, or Composer will delete the active theme/plugin from disk!**

3. **Safe Lockfile Alignment for the 17+ Drifted Bedrock Sites & 9 Broken `composer.lock` Sites:**
   - **Rule for aligning `composer.lock` to what's ALREADY running on disk without accidental upgrades/downgrades:**
     1. Take a full GDrive backup (`Files + DB`).
     2. Audit disk versions vs `composer.json` constraints (`riad.ly` 24 drifts, `stage.riad.ly` 16, `sahem.ly` 14, `mg.staging.ly`, `misaha.staging.ly`, `craft-store.staging.ly`, `quranlibya`, `elegant`, `strade.staging.ly`, etc.).
     3. Disable WP-CLI/Admin shadow updates permanently in Bedrock (`AUTOMATIC_UPDATER_DISABLED=true`, `DISALLOW_FILE_MODS=true` in **all** environments including `staging` — currently `development.php` sets `false` and operators/CyberPanel still run `wp` / dashboard updates!). Update *only* through Bedrock Forge (`composer`).
     4. Regenerate `composer.lock` per staging site first (`mg`, `misaha`, `craft-store`, `quranlibya`, `elegant`, `stage.riad`, `sahem`, `alnosd`, `ct`, `fitness`, `lamah`, `strade.staging.ly`), test site health, then promote via **Sync Updates**.

4. **Forge Environment Metadata & Server Fixes:**
   - Re-tag `hyundai.staging.ly` (`eid=40`) and `strade.staging.ly` (`eid=48`) from `production` -> `staging`, assign Google Drive folders, and run initial plugin/theme scans.
   - Run fresh `plugin:scan` & `theme:scan` on the 8 unscanned / stale environments (`libyanheros.org`, `admin.strade.ly`, `admin.toobaco.ly`, `toobaco.ly`, etc.).
   - Reclassify or exclude Next.js sites `strade.ly` (`eid=52`) and `store.toobaco.ly` (`eid=53`) from WP backup jobs.
   - Update `http://elegant.staging.ly` (`eid=25`) and `http://e-naas.staging.ly` (`eid=27`) URLs and `.env` `WP_HOME` to `https://` once SSL certs are verified; enable `check_ssl` on production monitors; configure backup/cleanup schedules.
   - Verify SSH access and inspect the 8 production sites on `Lamah Internal` (`46.224.201.233`) via Forge UI / server key for the same `packeton.lamah.ly`, `composer.lock`, and `lsphp` issues.
   - Add `"config": { "platform": { "php": "8.3" } }` (matching each site's `vhost.conf` `lsphp` version) to Bedrock `composer.json` files and install `php8.3-curl php8.3-zip` on system CLI PHP on Staging/Strade where missing (`lsphp82` curl on Clients).

---

### Plan Self-Verification Before Implementation

- All 5 tasks map directly to verified failure modes observed in Postgres logs (`job_executions`), live server filesystems (29 sites), and Forge source files.
- Final verification gate before any PR/deploy from this plan:
  ```bash
  pnpm --filter @bedrock-forge/shared build
  pnpm --filter @bedrock-forge/api lint && pnpm --filter @bedrock-forge/api test && pnpm --filter @bedrock-forge/api build
  pnpm --filter @bedrock-forge/worker lint && pnpm --filter @bedrock-forge/worker test && pnpm --filter @bedrock-forge/worker build
  pnpm --filter @bedrock-forge/web lint && pnpm --filter @bedrock-forge/web test && pnpm --filter @bedrock-forge/web build
  ```
