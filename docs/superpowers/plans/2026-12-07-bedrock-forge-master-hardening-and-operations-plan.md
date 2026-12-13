# Bedrock Forge Master Hardening & Bedrock WordPress Operations Implementation Plan

> **For agentic workers:** Execute the plan task by task using the host tools. Steps use checkbox (`- [ ]`) syntax for tracking. Delegate only when requested by the user or required by applicable host instructions.

**Goal:** Eliminate critical security/memory/concurrency defects uncovered by the deep codebase audit and transform Bedrock Forge into a frictionless, Bedrock-native operations platform for Roots Bedrock, Composer, Sage/Acorn, and CyberPanel/OpenLiteSpeed fleets.

**Architecture:** Preserve the monorepo's `Controller -> Service -> Repository` (`apps/api`), Zod-validated BullMQ processors (`apps/worker` + `packages/shared`), and TanStack Query frontend (`apps/web`) patterns while decoupling API/Worker runtime blast radius. Replace ad-hoc WP-CLI/file mutations that cause Bedrock shadow drift or `0600 root:root` lockouts with Composer-first, site-owner-aware, vhost-`lsphp`-matched operations.

**Tech Stack:** TypeScript 5 (strict), NestJS 11, BullMQ + Redis 7 (AOF), Prisma 7 + PostgreSQL 16, PHP 7.4–8.4 helper scripts, Composer 2, React 19 + Vite + TanStack Query, `ssh2`, `rclone` (GDrive + S3/R2/B2).

**Spec:** Supersedes and expands [2026-12-07-forge-fleet-and-composer-hardening.md](./2026-12-07-forge-fleet-and-composer-hardening.md) after its Tasks 1–4 & Fleet Option B execution.

---

## Plan Review: What the Previous Plan Solved vs. Deep Audit Gaps

### Completed in Previous Plan (`2026-12-07-forge-fleet-and-composer-hardening.md`)
- Non-destructive Composer rollback (`--skip-install=1` when Composer fails before package mutation), preventing silent `web/wp` core downgrades.
- Relaxed `composer validate` exit `2` (lockfile `content-hash` drift) into non-blocking warnings in `Compare & Sync`, plus `roots/wordpress` vs `roots/wordpress-no-content` metapackage fix.
- Shared browser-safe `resolveSitePhpBinary` / `WpCliBuilder` in `@bedrock-forge/shared` with `curl`/`zip` probing and stable `lsphp80-84` preference over `lsphp85+`.
- Duplicate `wp:core-update` `409 ConflictException` guard, stale backup `error_message: null` reset, pre-exec SSH socket close retry, and DNS/curl UI diagnostics.

### Critical Gaps Uncovered by Deep Codebase Review (Addressed Below)
1. **Remote Shell Injection, Proxy/IP Spoofing, SSRF & RBAC Escalation:** Unescaped double-quoted paths in `ServersService.detectBedrock` and `security` scripts; missing Express `trust proxy` + spoofable `X-Forwarded-For` leftmost IP in `IpAllowlistMiddleware`; SSRF via `::ffff:127.0.0.1` and unvalidated notification webhook URLs; `MAINTAINER` -> `ADMIN` escalation via `POST /job-executions/:id/retry`; unlimited TOTP brute-force in `AuthService.login`.
2. **Site-Breaking Bedrock `.env` & File Editor Bugs:** `RemoteOpsService.writeSafeTextFile` writes `0600 root:root` (crashing CyberPanel/OLS sites with HTTP 500), converts single-quoted Bedrock salts with `$` into double-quoted strings (corrupting salts via `phpdotenv` variable interpolation), always reports `"same"` when comparing masked `.env` secrets across environments, and leaks unmasked `.env` via File Browser.
3. **Composer Pin Destruction & Shadow Drift in Plugins/Themes:** `composer-manager.php` overwrites exact version pins (`1.2.3` -> `^1.2`), omits `--no-dev`, blocks `wpackagist-theme/*` / `roots/sage` / `roots/acorn` / private repos, runs `N` separate Composer jobs on bulk plugin actions, and `ThemesTab` bypasses Composer completely via `wp theme ...`.
4. **Broken Bedrock Provisioning, Restore & Daily Tools:** Backend `POST /projects/:projectId/environments/clone` has no UI button; `handleProjectRestore` forgets OLS `docRoot -> public_html/web` (exposing `.env` publicly!); `handleGitDeploy` passes `rootPath` instead of `web/wp` to WP-CLI; `plugin-scan.php` ignores Bedrock `DB_PREFIX` and takes 10–45s via serial HTTP calls; `wp-cron.php` lists intervals instead of events; `wp-cleanup.php` crashes on MariaDB 10.x; `wp-debug.php` doesn't work on stock Roots Bedrock; cache flush skips LiteSpeed Cache, `lsphp` OPcache, Redis, and Acorn/Sage.

---

## Global Constraints

- **Zero shell interpolation:** Every remote shell path, URL, or argument MUST use `shellQuote()` from `@bedrock-forge/shared` and strict path validation — never double-quoted `"${var}"`.
- **Ownership & permission preservation:** Remote file writes (`.env`, `.htaccess`, `config/*.php`, `composer.json`, SSO tokens) MUST preserve or assign `siteOwner:webGroup` (`0640` for `.env`, `0644` for web files, `+x` preserved on `vendor/bin/*`).
- **Bedrock Composer authority:** On Bedrock environments (`is_bedrock === true`), plugin/theme installs, updates, and removals must go through Composer (with `--no-dev`) unless explicitly marked as an unmanaged/manual extension, and intentional exact constraints must never be widened without user opt-in (`allowConstraintWidening`).
- **PHP 7.4–8.4 script compatibility:** All `apps/worker/scripts/*.php` files must run cleanly on PHP 7.4 through 8.4 (no PHP 8.0+ `str_starts_with`/`str_contains` without polyfills; no PHP 8.1 `: never` return types).
- **Strict monorepo boundaries:** `Controller -> Service -> Repository`, `class-validator` DTOs, explicit TypeScript return types (no `any`), shared constants/Zod schemas in `packages/shared`, and zero cross-app `../../../../worker/scripts` filesystem reaches once scripts move to a shared asset package/directory.

## Review Focus

- **Bedrock `.env` salt `$` corruption:** Saving `.env` when `AUTH_KEY` contains `$abc` or `#` or `"` must preserve single-quoted literal format `'...'` so `vlucas/phpdotenv` never interpolates `$abc` as an empty variable.
- **OLS `docRoot` exposure after project restore:** Restoring an archived Bedrock project on CyberPanel must verify `vhost.conf` `docRoot` points to `$VH_ROOT/public_html/web` (never `$VH_ROOT/public_html`) before serving traffic.
- **Large archive OOM crash (`>768MB`):** Verifying gzip magic bytes on downloaded backups must read only bytes `0..1` via `FileHandle.read`, never `fs.readFile(localFile)`.
- **MariaDB 10.x post-revision cleanup:** Keeping newest `N` revisions per post must execute without correlated references inside nested derived tables (`SQLSTATE[42S22]` on MariaDB 10.6/10.11).
- **Proxy IP spoofing:** Sending `X-Forwarded-For: 127.0.0.1` from an untrusted client through Nginx must not bypass `IpAllowlistMiddleware` or merge all users into Nginx's Docker bridge rate-limit bucket.

---

## Track A: Critical Security, Memory & Runtime Stability

### Task 1: Remote Command Injection, Proxy/SSRF Hardening & Auth/RBAC Fixes

**Files:**
- Modify: `apps/api/src/modules/servers/dto/detect-bedrock.dto.ts`
- Modify: `apps/api/src/modules/servers/servers.service.ts:245-270,580-595`
- Modify: `apps/worker/src/processors/security/services/security-remediation-safety.service.ts:85-135`
- Modify: `apps/worker/src/processors/security/hardening-actions.ts:535-960`
- Modify: `apps/worker/src/processors/security/environment-checks.ts:375-590`
- Modify: `apps/api/src/main.ts`
- Modify: `apps/api/src/common/middleware/ip-allowlist.middleware.ts`
- Modify: `apps/api/src/modules/settings/settings.service.ts:125-175`
- Modify: `apps/api/src/modules/notifications/dto/notification.dto.ts`
- Modify: `apps/api/src/modules/notifications/notifications.service.ts:195-360`
- Modify: `apps/api/src/modules/job-executions/job-executions.service.ts:96-335`
- Modify: `apps/api/src/modules/auth/auth.service.ts:70-105`
- Modify: `apps/api/src/modules/auth/jwt.strategy.ts:25-42`
- Test: `apps/api/src/modules/servers/servers.service.spec.ts`
- Test: `apps/api/src/common/middleware/ip-allowlist.middleware.spec.ts`
- Test: `apps/api/src/modules/job-executions/job-executions.service.spec.ts`
- Test: `apps/api/src/modules/auth/auth.service.spec.ts`

**Interfaces:**
- Produces: `assertSafeOutboundWebhookUrl(rawUrl: string): Promise<URL>` in `apps/api/src/common/security/ssrf-guard.ts` (uses `ipaddr.process()` to normalize IPv4-mapped IPv6 `::ffff:...`, blocks loopback/RFC1918/link-local/metadata IPs, and sets `redirect: "error"` on outbound webhook `fetch`).
- Produces: `REQUIRED_ROLE_BY_JOB_TYPE: Record<JobType, Role>` in `packages/shared/src/queues.ts` enforced by `JobExecutionsService.retry(id, actorRoles)`.

- [ ] **Step 1: Write failing unit tests for shell quoting, IP spoofing, SSRF, RBAC retry, and TOTP lockout**
  - `servers.service.spec.ts`: `detectBedrock` rejects paths outside `/^\/[a-zA-Z0-9_./-]+$/` (e.g. `"/var/www/$(id)"`) with `BadRequestException` and quotes commands via `shellQuote`.
  - `ip-allowlist.middleware.spec.ts`: request with `X-Forwarded-For: 127.0.0.1, 203.0.113.9` resolves client IP `203.0.113.9` (rightmost untrusted hop) and fails closed (`403`) when not allowlisted.
  - `ssrf-guard.spec.ts`: rejects `http://[::ffff:169.254.169.254]/latest/meta-data` and `302` redirects to `127.0.0.1`.
  - `job-executions.service.spec.ts`: `MAINTAINER` retrying a `backup:restore` or `environment:decommission` execution throws `ForbiddenException`.
  - `auth.service.spec.ts`: 5 consecutive invalid TOTP codes increment `login_failures`, set `locked_until`, and `JwtStrategy.validate` rejects tokens while `locked_until > now`.
- [ ] **Step 2: Run targeted API & Worker tests to confirm failure**
  - Run: `pnpm --filter @bedrock-forge/api test -- servers.service.spec ip-allowlist job-executions.service.spec auth.service.spec`
  - Expected: FAIL on new security assertions.
- [ ] **Step 3: Implement the security fixes**
  - Validate `DetectBedrockDto.path` with `@Matches(/^\/[a-zA-Z0-9_./-]+$/)` and replace all double-quoted remote paths in `servers.service.ts`, `security-remediation-safety.service.ts` (also fix `DISALLOW_FILE_EDIT` insertion after `<?php` instead of before it), `hardening-actions.ts`, and `environment-checks.ts` with `shellQuote()`. Fix `ServersService` SSH pool stats key lookup using `buildSshPoolKey(sshConfig)`.
  - Configure `app.set("trust proxy", 1)` in `apps/api/src/main.ts`; update `nginx/default.conf` & `IpAllowlistMiddleware` to evaluate `req.ip` (failing closed on DB error unless allowlist is disabled) without trusting Docker bridge CIDR as a bypass for proxied client requests.
  - Extract `assertSafeOutboundWebhookUrl` and call it in `SettingsService.testWebhook`, `NotificationsService`, and `ReportProcessor` with `redirect: "error"`.
  - Enforce `REQUIRED_ROLE_BY_JOB_TYPE` in `JobExecutionsService.retry`; move `resetLoginFailures` after TOTP success, increment `login_failures` on bad TOTP, and check `user.locked_until` in `JwtStrategy.validate`.
- [ ] **Step 4: Run tests to verify PASS**
  - Run: `pnpm --filter @bedrock-forge/api test && pnpm --filter @bedrock-forge/worker test -- security`
  - Expected: PASS.
- [ ] **Step 5: Commit**
  - `git commit -m "fix(security): close SSH injection, proxy IP spoofing, SSRF, RBAC retry, and MFA lockout gaps"`

---

### Task 2: Streaming Memory Safety, MySQL/MariaDB Resilience, Graceful Shutdown & PHP 7.4+ Polyfills

**Files:**
- Modify: `apps/worker/src/processors/backup/backup.processor.ts:640-655`
- Modify: `apps/worker/scripts/backup.php:1175-1195`
- Modify: `apps/worker/src/processors/sync/sync.processor.ts:80-110,350-365,1435-1455`
- Modify: `apps/worker/src/processors/sync/services/sync-db.service.ts:888-905`
- Modify: `apps/worker/src/processors/sync/services/sync-updates.service.ts:800-810`
- Modify: `apps/worker/scripts/search-replace.php:465-590`
- Modify: `apps/worker/src/main.ts:65-102`
- Modify: `apps/worker/scripts/wp-actions.php`, `wp-logs.php`, `wp-cleanup.php`, `wp-cron.php`, `wp-debug.php`, `wp-users.php`
- Test: `apps/worker/src/processors/backup/backup.php-staging-integrity.spec.ts`
- Test: `apps/worker/src/scripts/search-replace.spec.ts`

**Interfaces:**
- Produces: `readFileMagicBytes(filePath: string, length = 2): Promise<Buffer>` using `fs/promises` `open()` + `handle.read(buf, 0, length, 0)` + `handle.close()`.
- Produces: PHP 7.4 compatibility header (`poly_str_starts_with`, `poly_str_contains`, no `: never` return type) across all `apps/worker/scripts/*.php`.

- [ ] **Step 1: Write failing tests for 2-byte gzip header read, `mysqldump` flags, batched search-replace, dual sync locks, and shutdown order**
  - Assert `BackupProcessor` verifies `.tar.gz` magic bytes via `open()`/`read()` without calling `readFile()`.
  - Assert `mysqldump` invocations include `--no-tablespaces --set-gtid-purged=OFF` (or probe compatibility).
  - Assert `search-replace.php` processes rows in keyset/offset batches (`--batch-size=1000`), warns instead of exiting `1` on skipped `Serializable` (`C:`) objects, and skips raw SQL `REPLACE()` on serialized columns of keyless tables.
  - Assert `SyncProcessor` acquires env locks on both `sourceEnvironmentId` and `targetEnvironmentId` (sorted by ID to prevent deadlocks).
- [ ] **Step 2: Run worker tests to verify failure**
  - Run: `pnpm --filter @bedrock-forge/worker test -- backup.php-staging-integrity search-replace sync.processor.spec`
  - Expected: FAIL.
- [ ] **Step 3: Implement streaming, SQL, lock, and shutdown fixes**
  - Replace `readFile(localFile)` in `backup.processor.ts:643` with `readFileMagicBytes(localFile, 2)`; replace `writeFile(localTar, "")` in `sync-updates.service.ts:805` with `rm(localTar, { force: true })`; cap `RemoteExecutorService.runCommand` stdout/stderr ring buffer (default `16MB` max).
  - Add `--no-tablespaces` (and `--set-gtid-purged=OFF` when supported by `mysqldump --help`) across `backup.php`, `sync.processor.ts`, `sync-db.service.ts`, and `create-bedrock.processor.ts`.
  - Add keyset/chunked pagination (`1000` rows/chunk) to `search-replace.php`.
  - In `apps/worker/src/main.ts`, await `app.close()` *before* `sshPoolManager.destroy()`, and verify Redis + Postgres liveness in the `/worker/health` endpoint (aligning `Dockerfile` and `docker-compose.yml` healthcheck URLs).
  - Remove `: never` and add PHP 7.4 polyfills in `wp-actions.php`, `wp-logs.php`, `wp-cleanup.php`, `wp-cron.php`, `wp-debug.php`, `wp-users.php`; preserve executable bit (`+x`) on `vendor/bin/*` in `wp-actions.php`.
- [ ] **Step 4: Run worker test suite**
  - Run: `pnpm --filter @bedrock-forge/worker test`
  - Expected: PASS.
- [ ] **Step 5: Commit**
  - `git commit -m "fix(worker): stream gzip header check, batch search-replace, harden mysqldump and graceful shutdown"`

---

### Task 3: API/Worker Container Decoupling, DB/Redis Persistence & Security Module Alignment

**Files:**
- Move/Share: `apps/worker/scripts/*.php` -> `packages/remote-scripts/` (or copy into shared `/app/scripts` resolved via `FORGE_SCRIPTS_DIR`)
- Modify: `docker-compose.yml`, `Dockerfile`, `entrypoint.sh`, `deploy.sh`
- Modify: `apps/api/src/prisma/prisma.service.ts`, `apps/worker/src/prisma/prisma.service.ts`
- Modify: `apps/api/src/gateways/socket-io.adapter.ts`
- Modify: `apps/api/src/modules/security/security-remediations.service.ts`, `apps/worker/src/processors/security/services/security-hardening.service.ts`
- Modify: `apps/worker/src/processors/system-backup/system-backup.processor.ts`
- Test: `apps/api/src/modules/security/security-remediations.service.spec.ts`

**Interfaces:**
- Produces: Separate `forge-api` and `forge-worker` services in `docker-compose.yml` sharing image `bedrock-forge/forge:${IMAGE_TAG}`, wired via `@socket.io/redis-adapter`, explicit `pg.Pool({ max: 12, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000 })`, and Redis `--appendonly yes --appendfsync everysec`.

- [ ] **Step 1: Write failing tests for `SecurityRemediationsService` payload contract & `pg.Pool` config**
  - Assert `SecurityRemediationsService.applyRemediation` enqueues via `JobOrchestratorService` with `{ serverId, environmentId, jobExecutionId, actions: [dto.actionType], findingId, resource }` matching `SecurityHardeningService`.
- [ ] **Step 2: Run tests to confirm failure**
  - Run: `pnpm --filter @bedrock-forge/api test -- security`
  - Expected: FAIL.
- [ ] **Step 3: Decouple services, enable Redis AOF + Socket.IO Redis adapter, and align Security/DR**
  - Resolve helper scripts via a unified `resolveForgeScriptPath(name)` helper instead of `../../../../worker/scripts`.
  - Wire `@socket.io/redis-adapter` in `SocketIoAdapter`; split `forge-api` and `forge-worker` in `docker-compose.yml` (`RUN_MODE=api` vs `RUN_MODE=worker` in `entrypoint.sh`, running `RUN_MIGRATIONS_ONLY=true` once in `deploy.sh` before cutover).
  - Enable `--appendonly yes` on Redis, tune BullMQ `removeOnComplete: 200` / `removeOnFail: 500`, and add encrypted `rclone.conf` + encrypted key-metadata verification to `SystemBackupProcessor` (plus versioned `v1:<keyId>:...` envelope support in `EncryptionService` for key rotation).
  - Fix `SecurityRemediationsService` <-> `SecurityHardeningService` payload contract.
- [ ] **Step 4: Verify builds & tests**
  - Run: `pnpm turbo lint test build`
  - Expected: PASS.
- [ ] **Step 5: Commit**
  - `git commit -m "arch(infra,security): decouple api and worker containers, enable redis AOF, and fix security remediation contract"`

---

## Track B: Bedrock WordPress Operational Excellence

### Task 4: Bedrock `.env` Studio, Salt Rotator, Permission Preservation & Config Guardrails

**Files:**
- Modify: `apps/api/src/modules/remote-ops/remote-ops.service.ts`
- Modify: `apps/api/src/modules/remote-ops/remote-ops.controller.ts`
- Modify: `apps/api/src/modules/remote-ops/dto/remote-ops.dto.ts`
- Modify: `apps/web/src/pages/project-detail/RemoteOpsTab.tsx`
- Test: `apps/api/src/modules/remote-ops/remote-ops.service.spec.ts`
- Test: `apps/web/src/pages/project-detail/RemoteOpsTab.spec.tsx`

**Interfaces:**
- Produces:
  - `POST /api/environments/:id/env-file/rotate-salts` -> generates all 8 cryptographically random 64-char WordPress salts (`AUTH_KEY`, `SECURE_AUTH_KEY`, `LOGGED_IN_KEY`, `NONCE_KEY`, `AUTH_SALT`, `SECURE_AUTH_SALT`, `LOGGED_IN_SALT`, `NONCE_SALT`) wrapped in single quotes `'...'`.
  - `BedrockEnvDiagnostics` on `GET /api/environments/:id/env-file`: validates `WP_ENV`, `WP_HOME`, `WP_SITEURL` (`${WP_HOME}/wp`), `DB_PREFIX`, missing salts, and runtime `config/application.php` constants (`DISALLOW_FILE_MODS`, `DISALLOW_FILE_EDIT`, `WP_DEBUG`).
  - `EnvCompareRow.valueHashMatch: boolean` & `sharedSecretWarning: boolean` in `compareEnvFiles()`.

- [ ] **Step 1: Write failing tests for `.env` ownership/mode preservation, single-quote `$` salt safety, secret hash comparison, and File Browser `.env` masking**
  - Assert `writeSafeTextFile` preserves existing `uid:gid` and mode (`0640` for `.env`, `0644` for `web/.htaccess`, never `0600 root:root`) and triggers `/usr/local/lsws/bin/lswsctrl reload` when `web/.htaccess` or `.htaccess` changes on OpenLiteSpeed.
  - Assert `mergeMaskedEnvContent` formats secrets containing `$`, `"`, or `#` using single quotes (`'...'`, escaping embedded `'` cleanly) so `vlucas/phpdotenv` never expands `$VAR`.
  - Assert `compareEnvFiles` compares SHA-256 digests of raw secret values *before* masking (reporting `"different"` when `DB_PASSWORD` differs, and setting `sharedSecretWarning: true` when staging and production share identical `DB_PASSWORD` or `AUTH_KEY`).
  - Assert `GET /environments/:id/files/read?path=.env` masks secrets (or redirects to `readEnvFile`) and logs audit access.
- [ ] **Step 2: Run `remote-ops` tests to confirm failure**
  - Run: `pnpm --filter @bedrock-forge/api test -- remote-ops.service.spec`
  - Expected: FAIL.
- [ ] **Step 3: Implement Bedrock `.env` Studio & safe remote writer**
  - Update `writeSafeTextFile` in `remote-ops.service.ts` to stat existing `uid:gid` & mode (falling back to `detectSiteOwnerAndGroup` -> `owner:webGroup`, `0640` for `.env*`, `0644` otherwise) and reload OLS after `.htaccess` edits.
  - Fix `mergeMaskedEnvContent`, `compareEnvFiles` hash comparison, File Browser `.env` masking guard, `rotateSalts()`, and `BedrockEnvDiagnostics` (`WP_SITEURL` missing `/wp` warning, `WP_ENV` mismatch warning).
  - Upgrade `RemoteOpsTab.tsx` with: (a) Structured Key-Value table mode + Raw Editor toggle, (b) per-key eye reveal button (`?reveal_key=`), (c) **1-Click Rotate WP Salts** button, (d) Bedrock invariant checklist banner, and (e) secret diff badges + shared-production-secret warning in Compare tab.
- [ ] **Step 4: Run API & Web tests**
  - Run: `pnpm --filter @bedrock-forge/api test -- remote-ops && pnpm --filter @bedrock-forge/web test -- RemoteOpsTab`
  - Expected: PASS.
- [ ] **Step 5: Commit**
  - `git commit -m "feat(remote-ops): preserve Bedrock file ownership, fix salt quoting and env compare, add salt rotator and diagnostics"`

---

### Task 5: Bedrock-Native Composer Engine — Package Pinning, Composer Themes, Batch Actions & Fast Scans

**Files:**
- Modify: `apps/worker/scripts/composer-manager.php`
- Modify: `apps/worker/scripts/plugin-scan.php`
- Modify: `apps/worker/src/processors/plugin-scan/plugin-scan.processor.ts`
- Modify: `apps/worker/src/processors/theme-scan/theme-scan.processor.ts`
- Modify: `apps/api/src/modules/plugin-scans/plugin-scans.controller.ts`, `plugin-scans.service.ts`, `dto/`
- Modify: `apps/web/src/pages/project-detail/plugins/PluginsTab.tsx`
- Modify: `apps/web/src/pages/project-detail/ThemesTab.tsx`
- Modify: `packages/shared/src/types.ts`
- Test: `apps/worker/src/scripts/composer-manager-scripts.spec.ts`
- Test: `apps/web/src/pages/project-detail/plugins/PluginsTab.spec.tsx`

**Interfaces:**
- Produces:
  - `POST /api/environments/:id/plugins/batch` accepting `{ action: "update" | "activate" | "deactivate" | "delete" | "pin" | "unpin", slugs: string[], allowConstraintWidening?: boolean }` -> executes **1** BullMQ job, **1** Composer transaction (`--no-dev`), and **1** post-scan.
  - `GET /api/environments/:id/composer-manifest` -> synchronous read-only inspection of `composer.json`, `composer.lock` sync status, `config.platform.php`, and pinned packages (`extra.bedrock-forge.pinned: string[]`) without queueing a BullMQ job.
  - Composer-managed theme support (`wpackagist-theme/*`, `roots/sage`, GitHub Catalog `type: "theme"`) in `composer-manager.php`, `ThemeScanProcessor`, and `ThemesTab.tsx`.

- [ ] **Step 1: Write failing tests for pin preservation, `--no-dev`, `DB_PREFIX` scan, batch updates, and Composer themes**
  - `composer-manager-scripts.spec.ts`:
    - `--action=update-all` leaves exact pins (`"wpackagist-plugin/woocommerce": "9.4.2"` or packages listed in `extra.bedrock-forge.pinned`) untouched instead of rewriting to `^9.4`.
    - Accepts `wpackagist-theme/*` and standard vendor/package names (`^[a-z0-9_.-]+/[a-z0-9_.-]+$`), always passes `--no-dev` on install/update/remove, and preserves installed version (`^X.Y`) on `migrate-to-composer`.
    - `plugin-scan.php` reads `DB_PREFIX` from `dirname($docroot)/.env` on Bedrock (`.../web`) and batches WordPress.org update lookups into a single HTTP POST to `https://api.wordpress.org/plugins/update-check/1.1/` (<2s instead of 40s).
- [ ] **Step 2: Run worker script & UI tests to verify failure**
  - Run: `pnpm --filter @bedrock-forge/worker test -- composer-manager-scripts && pnpm --filter @bedrock-forge/web test -- PluginsTab`
  - Expected: FAIL.
- [ ] **Step 3: Implement Bedrock-native Composer package & theme management**
  - Refactor `composer-manager.php` to honor exact pins + `extra.bedrock-forge.pinned`, support `--action=batch-update --packages=a,b,c`, pass `--no-dev`, allow `wpackagist-theme/*` and vendor packages, and expose `composer audit --format=json`.
  - Fix `plugin-scan.php` `DB_PREFIX` + parent `.env` lookup + single batch `update-check/1.1/` request; add `roots/bedrock-autoloader` verification so subdirectory MU-plugins are only marked active when `bedrock-autoloader.php` is present.
  - Add `POST /environments/:id/plugins/batch` and `GET /environments/:id/composer-manifest`; update `PluginsTab.tsx` to send 1 batch job, show **Pin/Lock** toggle, and open `composer.json` instantly.
  - Update `ThemeScanProcessor` & `ThemesTab.tsx` so Bedrock environments install/update/remove themes via Composer (`wpackagist-theme/<slug>`) or GitHub Catalog (`type: "theme"`, including GitHub Release `.zip` assets) instead of unmanaged `wp theme` mutations.
- [ ] **Step 4: Run tests**
  - Run: `pnpm --filter @bedrock-forge/worker test && pnpm --filter @bedrock-forge/web test -- PluginsTab ThemesTab`
  - Expected: PASS.
- [ ] **Step 5: Commit**
  - `git commit -m "feat(bedrock-packages): add package pinning, batch composer updates, composer themes, and fast batch plugin scans"`

---

### Task 6: 1-Click "Create Staging from Production", Provisioning/Restore Fixes, Sage Build Pipeline & Git Push-Back

**Files:**
- Modify: `apps/worker/src/processors/create-bedrock/create-bedrock.processor.ts`
- Modify: `apps/api/src/modules/environments/environments.service.ts`, `environments.controller.ts`, `dto/environment.dto.ts`
- Modify: `apps/web/src/pages/project-detail/environments/AddEnvironmentWizard.tsx` (or `EnvironmentsTab`)
- Modify: `apps/web/src/pages/project-detail/GitDeployTab.tsx`
- Test: `apps/worker/src/processors/create-bedrock/create-bedrock.processor.spec.ts`
- Test: `apps/web/src/pages/project-detail/GitDeployTab.spec.tsx`

**Interfaces:**
- Produces:
  - **"Clone Production to New Staging"** wizard flow in `AddEnvironmentWizard.tsx` calling `POST /api/projects/:projectId/environments/clone` with automatic `WP_ENV=staging`, `DISALLOW_INDEXING=true` (`blog_public=0`), CyberPanel Let's Encrypt SSL (`/api/issueSSL`), and `config.platform.php` alignment.
  - `POST /api/environments/:id/git/commit-composer` -> commits and pushes server-side `composer.json` + `composer.lock` changes to a branch or current tracking branch so Forge UI plugin updates never get wiped by `git reset --hard`.
  - Optional `GitDeployOptions`: `{ strategy: "in_place" | "release_artifact", buildThemeAssets?: boolean, themeSlug?: string }` supporting Roots Sage (`composer install --no-dev` + `npm/yarn build` + `wp acorn optimize`) or GitHub Release `.zip` artifact deploys.

- [ ] **Step 1: Write failing tests for Bedrock provisioning, project restore `docRoot`, Git deploy `web/wp` path, and UI WebSocket reset**
  - `create-bedrock.processor.spec.ts`:
    - Assert `.htaccess` writes `RewriteRule ^(.*)$ web/$1 [L]` (no literal `\$1`) AND writes `web/.htaccess` standard WordPress rewrite rules.
    - Assert `handleCreateBedrock` issues CyberPanel SSL (`ssl: 1` + `/api/issueSSL`), runs `resolveSitePhpBinary` for `composer create-project`, and runs `wp core install` when not cloning.
    - Assert `handleProjectRestore` rewrites OLS `vhost.conf` `docRoot` to `$VH_ROOT/public_html/web` and reloads `lsws` so `.env` is never web-accessible.
    - Assert `handleGitDeploy` resolves `wpCorePath = await resolveWpCorePath(executor, rootPath)` (`.../web/wp`), uses site `lsphp` for `composer install --no-dev`, checks `git status --porcelain` before `git reset --hard` (aborting or auto-stashing with clear warning if `composer.json`/`composer.lock` has uncommitted UI updates), and uses `fixCyberPanelOwnership()`.
  - `GitDeployTab.spec.tsx`: assert `isDeploying` resets on `job:completed` / `job:failed`, refreshes `git_current_commit`, and prompts confirmation with pending commit diff preview before deploying to `production`.
- [ ] **Step 2: Run tests to verify failure**
  - Run: `pnpm --filter @bedrock-forge/worker test -- create-bedrock && pnpm --filter @bedrock-forge/web test -- GitDeployTab`
  - Expected: FAIL.
- [ ] **Step 3: Implement provisioning/restore/deploy fixes, 1-Click Staging Clone UI, Sage build support, and Git push-back**
  - Fix `.htaccess` `$1`, `web/.htaccess`, SSL issuance, `wp core install`, `handleProjectRestore` OLS `docRoot`, `resolveWpCorePath` in `CreateBedrockProcessor`, and site `lsphp` + `config.platform.php` sync.
  - Add Sage build steps (`yarn/npm build` + `wp acorn optimize`) & GitHub Release artifact option + `commit-composer` git push-back.
  - Wire **"1-Click Create Staging from Production"** in `AddEnvironmentWizard.tsx`, and add commit diff preview, production confirmation dialog, and WebSocket state completion to `GitDeployTab.tsx`.
- [ ] **Step 4: Run tests**
  - Run: `pnpm --filter @bedrock-forge/worker test -- create-bedrock && pnpm --filter @bedrock-forge/web test -- GitDeployTab`
  - Expected: PASS.
- [ ] **Step 5: Commit**
  - `git commit -m "feat(bedrock-deploy): add 1-click staging clone UI, fix OLS docRoot and WP-CLI paths, support Sage builds and git composer push-back"`

---

### Task 7: Daily Bedrock Operations Toolkit — 1-Click Magic SSO, Full-Stack Cache Purge, WP-Cron, MariaDB Cleanup & Logs

**Files:**
- Modify: `apps/worker/scripts/wp-quick-login.php`
- Modify: `apps/worker/scripts/wp-cron.php`
- Modify: `apps/worker/scripts/wp-cleanup.php`
- Modify: `apps/worker/scripts/wp-debug.php`
- Modify: `apps/worker/scripts/wp-logs.php`
- Modify: `apps/worker/scripts/wp-actions.php`
- Modify: `apps/worker/scripts/wp-users.php`
- Modify: `apps/api/src/modules/environments/environments.service.ts:725-765`
- Modify: `apps/api/src/modules/wp-actions/wp-actions.controller.ts`, `wp-actions.service.ts`
- Modify: `apps/web/src/pages/project-detail/EnvironmentQuickBar.tsx`
- Modify: `apps/web/src/pages/project-detail/tools/components/WpCronJobsCard.tsx`, `ErrorLogsCard.tsx`, `QuickFixActionsCard.tsx`
- Test: `apps/worker/src/scripts/wp-tools-scripts.spec.ts` (Create)

**Interfaces:**
- Produces:
  - **1-Click Magic WP-Admin Login** in `EnvironmentQuickBar.tsx` (`POST /api/environments/:id/wp-quick-login` auto-selecting primary administrator when `userId` omitted, `chown`ing token file to site user, requiring an inline auto-submitted `POST` form so Slack/browser `GET`/`HEAD` link unfurlers never consume the token, and sweeping expired `bf-login-*.php` files).
  - **Full-Stack Bedrock Cache Purge** (`action: "purge_all_caches"` | `"purge_lscache"` | `"purge_opcache"` | `"purge_redis"` | `"purge_acorn"` | `"purge_cloudflare"`), plus automatic per-environment Cloudflare zone purge after `sync:*`, `plugin:*`, and `git-deploy`.
  - Interactive WP-Cron endpoints (`POST /environments/:id/wp-actions/cron/run`, `DELETE .../cron/:hook`) + Bedrock System Cron Health check (`DISABLE_WP_CRON` vs OS `crontab -l`).

- [ ] **Step 1: Write failing PHP/unit tests for MariaDB cleanup SQL, `wp-cron` event output, Bedrock `WP_DEBUG`, and bot-safe `wp-quick-login`**
  - `wp-tools-scripts.spec.ts`:
    - `wp-cleanup.php` revision pruning SQL contains no outer column references inside nested derived subqueries (compatible with MariaDB 10.6+) and supports WooCommerce `actionscheduler_actions` / `actionscheduler_logs` cleanup.
    - `wp-cron.php` calls `wp cron event list --format=json` (returning `{ hook, next_run_gmt, schedule, recurrence }`) via site `lsphp` + `WpCliBuilder`, matching the SQL fallback schema identically.
    - `wp-debug.php` detects Bedrock `config/application.php` / `config/environments/*.php`, safely toggles `WP_DEBUG=true`, `WP_DEBUG_LOG=true`, `WP_DEBUG_DISPLAY=false` without clobbering `.env` ownership to `0440 root`.
    - `wp-quick-login.php` returns `200` lightweight HTML auto-POST form on `GET`/`HEAD` without deleting itself, and only logs in + `unlink`s on `POST`.
- [ ] **Step 2: Run `wp-tools-scripts.spec.ts` to verify failure**
  - Run: `pnpm --filter @bedrock-forge/worker test -- wp-tools-scripts.spec`
  - Expected: FAIL.
- [ ] **Step 3: Implement the Bedrock daily operations toolkit**
  - Rewrite `wp-cleanup.php` revision purge using two-step ID batching or `LEFT JOIN` cutoff; fix `wp-actions.php` `DB_PREFIX` + non-destructive plugin deactivation via DB option backup instead of renaming `web/app/plugins`; fix `wp-cron.php`, `wp-debug.php`, `wp-quick-login.php`, and add OpenLiteSpeed vhost logs (`/home/<domain>/logs/*.error_log`, `/usr/local/lsws/logs/error.log`) + Acorn logs (`web/app/cache/acorn/logs/*.log`) to `wp-logs.php`.
  - Implement full-stack cache purge (LSCache without `--skip-plugins`, `lsphp` worker graceful recycle for OPcache, Redis object-cache flush, `wp acorn optimize:clear`, Elementor/Divi `web/app/uploads/et-cache`, and per-project/domain Cloudflare Zone purge).
  - Add **1-Click Magic WP-Admin** button & **Purge All Caches** dropdown to `EnvironmentQuickBar.tsx`; add **Run Now / Run Due / Cron Health** to `WpCronJobsCard.tsx`; add **Rebuild `bedrock-autoloader` Cache** to `QuickFixActionsCard.tsx`; add WP User create/password-reset/role/session-logout actions.
- [ ] **Step 4: Run tests**
  - Run: `pnpm --filter @bedrock-forge/worker test -- wp-tools-scripts.spec wp-actions && pnpm --filter @bedrock-forge/api test -- wp-actions`
  - Expected: PASS.
- [ ] **Step 5: Commit**
  - `git commit -m "feat(bedrock-tools): add 1-click magic SSO, full-stack LSCache/OPcache/Acorn purge, interactive cron, and MariaDB cleanup fix"`

---

### Task 8: Bedrock Drift Governance, Fleet-Wide Bulk Operations, Multi-Target S3/R2 Backups & Restore Drills

**Files:**
- Modify: `apps/api/src/modules/config-drift/config-drift.service.ts`
- Modify: `apps/web/src/pages/project-detail/DriftTab.tsx`
- Modify: `apps/web/src/pages/settings/plugins/components/InstalledPluginsInventory.tsx`
- Modify: `apps/web/src/components/layout/Header.tsx`, `apps/web/src/lib/websocket.ts`
- Modify: `prisma/schema.prisma` (composite indexes, `StorageTarget` config for `gdrive` | `s3` | `r2` | `b2`, FK cleanup)
- Modify: `apps/worker/src/processors/backup/backup.processor.ts`
- Test: `apps/api/src/modules/config-drift/config-drift.service.spec.ts`

**Interfaces:**
- Produces:
  - `BedrockDriftReport` in `ConfigDriftService`: compares **WP Core**, **Themes**, **Plugins**, **`composer.lock` vs Disk (Shadow Updates)**, **`config.platform.php` vs `lsphp`**, **`.env` security invariants (`DISALLOW_FILE_MODS`, `WP_DEBUG`)**, and **untracked Git working-tree files**, with 1-click remediation links.
  - Fleet-wide bulk action queue (`POST /api/fleet/bulk-action`) from `InstalledPluginsInventory.tsx` & `ProjectsPage.tsx` (bulk update specific plugin across selected environments, bulk backup, bulk scan, bulk cache purge).
  - Multi-target `rclone` backup storage (`gdrive`, `s3`, `r2`, `b2`) + scheduled **Automated Sandbox Restore Drill** (imports SQL dump into ephemeral test schema, runs integrity queries, drops schema, records `verified_restore_at`).

- [ ] **Step 1: Write failing tests for Bedrock Drift Report (Core, Themes, Shadow Updates, `WP_DEBUG`) and Socket.IO Manager reconnect**
  - Assert `ConfigDriftService.getDrift` detects WP Core version mismatch, Theme version mismatch, disk-ahead-of-lockfile shadow updates, and actual `WP_DEBUG` state.
  - Assert `Header.tsx` attaches `reconnect_attempt` to `socket.io` (Manager) and invalidates active TanStack Query keys on reconnect.
- [ ] **Step 2: Run tests to confirm failure**
  - Run: `pnpm --filter @bedrock-forge/api test -- config-drift`
  - Expected: FAIL.
- [ ] **Step 3: Implement Bedrock Drift Governance, Fleet Bulk Operations, S3/R2 storage, and DB indexes/retention unification**
  - Expand `ConfigDriftService` & `DriftTab.tsx`; fix `Header.tsx` `socket.io.on("reconnect_attempt")` + query cache resync; wire `RetentionSettings` `AppSetting` keys into a single unified retention service; add missing composite indexes in `prisma/schema.prisma`.
  - Add fleet-wide multi-environment plugin update / scan / backup selection to `InstalledPluginsInventory.tsx`.
  - Generalize `rclone` remote prefix from hardcoded `gdrive:` to configurable storage providers (`gdrive`, Cloudflare R2, AWS S3, Backblaze B2) and implement `backup:verify-restore` ephemeral SQL restore drill.
- [ ] **Step 4: Run full monorepo verification gate**
  - Run: `pnpm turbo lint test build`
  - Expected: 0 errors, all suites PASS.
- [ ] **Step 5: Commit**
  - `git commit -m "feat(drift,fleet,backups): add Bedrock shadow-drift governance, fleet bulk actions, S3/R2 storage, and restore drills"`
