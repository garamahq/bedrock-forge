# PR #146 Review Remediation Implementation Plan

> **For agentic workers:** Execute the plan task by task using the host tools. Steps use checkbox (`- [ ]`) syntax for tracking. Delegate only when requested by the user or required by applicable host instructions.

**Goal:** Resolve all 5 code review findings (`R-1` through `R-5`) on `feat/safety-preflight-hardening` (`PR #146`) before merging into `main`, eliminating destructive no-op Composer rollbacks, enqueue validation gaps, root-owned `composer.json` writes, missing `--skip-themes` on DB upgrades, and bare-`php` autoloader health probes.

**Architecture:** Five self-contained surgical patches across `apps/worker` and `apps/api`, reusing existing repo helpers (`fixCyberPanelOwnership`, `checkSiteHealth`, `describeHealth`, `resolveSitePhpBinary`, `enqueueSyncAtomically`) without introducing new abstractions or altering external API contracts. Every task follows strict TDD (failing test first, minimal implementation, full verification).

**Tech Stack:** TypeScript (NestJS, BullMQ, Jest), PHP 7.1+ CLI scripts (`composer-manager.php`), `pnpm` monorepo.

## Global Constraints

- Follow `AGENTS.md`: Controller → Service → Repository (`sync.service.ts` uses `this.repo.findEnvironmentById`, never `PrismaService`).
- Reuse existing helpers (`fixCyberPanelOwnership` in `apps/worker/src/utils/processor-utils.ts`, `checkSiteHealth` / `describeHealth` in `apps/worker/src/utils/site-health.ts`).
- Do NOT break existing `composer-manager-scripts.spec.ts` assertions on `composer-manager.php` (note the bash fake composer test checks `--no-dev` / `-W` behavior).
- Keep all changes scoped to `feat/safety-preflight-hardening`; verify with `lint`, `test`, and `build` across affected packages before pushing to `PR #146`.

## Review Focus

1. **`composer-manager.php` test fixture compatibility:** Adding `--no-dev` to `composer-manager.php` triggers the `rm -rf web/app/themes/active-custom-theme` guard in `composer-manager-scripts.spec.ts:95` if a test runs with `custom-theme` fixture; verify exact test expectations in `composer-manager-scripts.spec.ts` before adding `--no-dev` to `update-all`/`restore`.
2. **Pre-resolve vs post-mutation failure in `PluginUpdateProcessor`:** Composer fails during dependency resolution without mutating `vendor/` (exit != 0, no `Package operations: [1-9]`, `Upgrading`, `Installing`, or `Removing` lines). Running `composer install` during rollback in that case downgrades drifted packages unnecessarily; `--skip-install=1` must trigger ONLY when no `vendor/` mutation occurred.
3. **Direct API bypass on `POST /sync/push`:** `SyncService.enqueuePush` must block archived projects immediately and enforce `google_drive_folder_id` when `scope !== "files"` and `!skipSafetyBackup`, matching `enqueueClone` and `enqueueUpdatesSync`.
4. **Root-owned `composer.json` / `composer.lock` after `wp:core-update`:** Writing `composer.json` over SSH as `root` must preserve original site ownership/permissions rather than leaving root-owned files on CyberPanel/OLS hosts.
5. **Remote PHP without `curl`/`zip` during SSH health probe:** `probeRemoteHealthOverSsh` must accept an optional `phpBin` (`lsphp`) so servers whose `/usr/bin/php` lacks extensions (like `Lamah Staging`) do not fail or misbehave during autoloader checks.

---

### Task 1 (`R-1`): Non-Destructive Rollback Guard & `--no-dev` in `PluginUpdateProcessor` + `composer-manager.php`

**Files:**
- Modify: `apps/worker/scripts/composer-manager.php:30-37,160-175,181,184,187,215`
- Modify: `apps/worker/src/processors/plugin-update/plugin-update.processor.ts:270-291,324-332`
- Test: `apps/worker/src/scripts/composer-manager-scripts.spec.ts`
- Test: `apps/worker/src/processors/plugin-update/plugin-update.health-rollback.spec.ts`

**Interfaces:**
- `composer-manager.php` accepts optional `--skip-install[=1|true]` when `--action=restore`; emits `skipped_install: boolean` in JSON output on `restore` when `--skip-install=1`.
- `PluginUpdateProcessor` helper `didComposerMutatePackages(output: string): boolean` inspects stdout/stderr for `/Package operations:\s*[1-9]|Writing lock file|Upgrading |Installing |Removing /i`.

- [ ] **Step 1: Write failing tests in `composer-manager-scripts.spec.ts` and `plugin-update.health-rollback.spec.ts`**

Add to `apps/worker/src/scripts/composer-manager-scripts.spec.ts`:
```ts
it("restores snapshot composer files without running composer install when --skip-install=1", () => {
  // Mutate composer.json & composer.lock after snapshot, run --action=restore --skip-install=1
  // Assert composer.json and composer.lock match original snapshot AND composerLog has no "ARGS:install"
});
```

Add to `apps/worker/src/processors/plugin-update/plugin-update.health-rollback.spec.ts`:
```ts
it("passes --skip-install=1 during rollback when composer update-all fails before mutating vendor", async () => {
  // Mock update-all failure with output "Your requirements could not be resolved to an installable set of packages."
  // Assert restore command includes "--skip-install=1"
});

it("runs full composer install rollback when composer update-all fails after mutating packages", async () => {
  // Mock update-all failure with output "Package operations: 1 install, 1 update\nUpgrading ... failed"
  // Assert restore command omits "--skip-install=1"
});
```

- [ ] **Step 2: Run targeted tests to verify they fail**

Run:
`pnpm --filter @bedrock-forge/worker test -- composer-manager-scripts plugin-update.health-rollback`
Expected: FAIL on `--skip-install=1` assertions (`composer install` was still invoked / `--skip-install=1` missing).

- [ ] **Step 3: Implement `--skip-install` and `--no-dev` in `composer-manager.php` and mutation check in `plugin-update.processor.ts`**

1. In `apps/worker/scripts/composer-manager.php`:
   - Add `'skip-install::'` to `getopt(...)` (`line 30`) and parse `$skipInstall = isset($opts['skip-install']) && ($opts['skip-install'] === '1' || $opts['skip-install'] === 'true' || $opts['skip-install'] === false);`.
   - In `$action === 'restore'` (`lines 160-175`): restore `composer.json` and `composer.lock` (or unlink `composer.lock` if snapshot had none), only call `runComposer('install --no-dev --no-interaction --prefer-dist ...')` / `runComposer('update --no-dev ...')` when `!$skipInstall`; when `$skipInstall` is true, `echo json_encode(['success' => true, 'restored' => true, 'skipped_install' => true]); exit(0);`.
   - Pass `--no-dev` on `restore`, `add`, `remove`, `update`, and `update-all` (`lines 169,172,181,184,187,215`) — checking `composer-manager-scripts.spec.ts:95` first to confirm whether existing tests assert `--no-dev` vs theme safety! (If `composer-manager-scripts.spec.ts:95` uses `--no-dev` to simulate a bug in an older test, verify why line 95 exists before modifying it and preserve its intent cleanly).
2. In `apps/worker/src/processors/plugin-update/plugin-update.processor.ts`:
   - Update `rollback(reason: string, skipComposerInstall = false)` so `--skip-install=1` is appended when `skipComposerInstall` is `true`.
   - At `lines 324-332`, compute `const mutated = didComposerMutatePackages(`${result.stdout}\n${result.stderr}`);` and call `await rollback("composer update-all failed", !mutated);`.

- [ ] **Step 4: Run targeted tests to verify pass**

Run:
`pnpm --filter @bedrock-forge/worker test -- composer-manager-scripts plugin-update`
Expected: PASS (all suites).

- [ ] **Step 5: Commit**

```bash
git add apps/worker/scripts/composer-manager.php apps/worker/src/processors/plugin-update/plugin-update.processor.ts apps/worker/src/scripts/composer-manager-scripts.spec.ts apps/worker/src/processors/plugin-update/plugin-update.health-rollback.spec.ts
git commit -m "fix(worker): guard plugin-update rollback with --skip-install on pre-resolve failures"
```

---

### Task 2 (`R-2`): Enforce Archived-Project & Google Drive Guardrails in `SyncService.enqueuePush`

**Files:**
- Modify: `apps/api/src/modules/sync/sync.service.ts:161-172`
- Test: `apps/api/src/modules/sync/sync.service.spec.ts`

**Interfaces:**
- `SyncService.enqueuePush(dto: SyncPushDto, actorRoles?: readonly string[]): Promise<SyncEnqueueResult>`
- Uses `this.repo.findEnvironmentById(dto.targetEnvironmentId)` (already exists on `SyncRepository`, returns `project.status` and `google_drive_folder_id`).

- [ ] **Step 1: Write failing unit tests in `sync.service.spec.ts`**

Add tests in `apps/api/src/modules/sync/sync.service.spec.ts`:
```ts
it("blocks enqueuePush when target project is archived", async () => {
  // Mock findEnvironmentById returning { project: { status: "archived" }, google_drive_folder_id: "folder-xyz" }
  // Expect BadRequestException matching /archived/i
});

it("blocks enqueuePush for database/both push when target lacks google_drive_folder_id and skipSafetyBackup is false", async () => {
  // Mock findEnvironmentById returning { project: { status: "active" }, google_drive_folder_id: null }
  // Expect BadRequestException matching /Google Drive folder/i
});

it("allows enqueuePush for files-only scope without google_drive_folder_id", async () => {
  // dto.scope = "files", google_drive_folder_id: null -> resolves cleanly
});
```

- [ ] **Step 2: Run test to verify it fails**

Run:
`pnpm --filter @bedrock-forge/api test -- sync.service.spec`
Expected: FAIL on the two new blocking assertions.

- [ ] **Step 3: Implement target guardrails in `SyncService.enqueuePush`**

In `apps/api/src/modules/sync/sync.service.ts:161-172`:
```ts
const targetEnv = await this.repo.findEnvironmentById(dto.targetEnvironmentId);
if (targetEnv.project.status === "archived") {
  throw new BadRequestException(
    "Project is archived — mutating operations are disabled.",
  );
}
const scope = dto.scope ?? "both";
if (scope !== "files" && !dto.skipSafetyBackup && !targetEnv.google_drive_folder_id) {
  throw new BadRequestException(
    "Target environment has no Google Drive folder configured. A safety backup is required before database sync unless an administrator enables skipSafetyBackup.",
  );
}
```
*(Note: Keep existing `sync.service.spec.ts` mocks compatible — verify all existing `enqueuePush` tests mock `findEnvironmentById` with `project: { status: "active" }` and `google_drive_folder_id` where needed.)*

- [ ] **Step 4: Run test to verify pass**

Run:
`pnpm --filter @bedrock-forge/api test -- sync.service.spec`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/modules/sync/sync.service.ts apps/api/src/modules/sync/sync.service.spec.ts
git commit -m "fix(api): enforce archived project and safety backup guards in enqueuePush"
```

---

### Task 3 (`R-3`): Preserve Ownership & Add Post-Update Health Check in `wp:core-update`

**Files:**
- Modify: `apps/worker/src/processors/wp-actions/wp-actions.processor.ts:12-20,785-1018`
- Test: `apps/worker/src/processors/wp-actions/wp-actions.processor.spec.ts`

**Interfaces:**
- Reuse `fixCyberPanelOwnership` from `../../utils/processor-utils` and `checkSiteHealth` / `describeHealth` from `../../utils/site-health`.
- Add `protected checkHealth(url: string): Promise<SiteHealthResult>` on `WpActionsProcessor` (matching `PluginUpdateProcessor` and `SyncProcessor` for testability).

- [ ] **Step 1: Write failing tests in `wp-actions.processor.spec.ts`**

Add tests in `apps/worker/src/processors/wp-actions/wp-actions.processor.spec.ts`:
```ts
it("preserves file ownership after Composer core update", async () => {
  // Spy on or assert chown/permission fix execution after Composer update completes
});

it("records pre- and post-update site health checks and surfaces unhealthy regression", async () => {
  // Stub checkHealth returning healthy=true pre-update and healthy=false (http_5xx) post-update
  // Assert execution fails (or records critical health error and restores snapshot)
});
```

- [ ] **Step 2: Run test to verify it fails**

Run:
`pnpm --filter @bedrock-forge/worker test -- wp-actions.processor.spec`
Expected: FAIL (`checkHealth` not called / ownership not restored).

- [ ] **Step 3: Implement ownership preservation & health verification in `processCoreUpdate`**

In `apps/worker/src/processors/wp-actions/wp-actions.processor.ts`:
1. Before running Composer / WP core update (`line 784`), record baseline health if `env.url` is set (`await this.checkHealth(env.url)`).
2. Extract or call `fixCyberPanelOwnership(executor, env.root_path, tracker, { preserveExecutable: true, preservePrivateFiles: true }).catch(() => {})` after `composer update` / `restoreSnapshot()` so `composer.json`, `composer.lock`, and `vendor/` never stay root-owned on CyberPanel hosts.
3. After `wp core update-db` and `core version` (`line 988`), run post-update `checkSiteHealth(env.url)` (retrying once on 5xx if needed), log `Post-update site health check` to `tracker`, and if `baseline?.healthy && !post.healthy`, trigger `restoreSnapshot()` and throw a clear health-regression error (matching `PluginUpdateProcessor` semantics).

- [ ] **Step 4: Run test to verify pass**

Run:
`pnpm --filter @bedrock-forge/worker test -- wp-actions.processor.spec`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/worker/src/processors/wp-actions/wp-actions.processor.ts apps/worker/src/processors/wp-actions/wp-actions.processor.spec.ts
git commit -m "fix(worker): preserve site ownership and verify health after wp:core-update"
```

---

### Task 4 (`R-4` & `R-5`): Add `--skip-themes` to `sync:updates` DB Upgrade & Pass `lsphpBin` to `probeRemoteHealthOverSsh`

**Files:**
- Modify: `apps/worker/src/utils/site-health.ts:178-206`
- Modify: `apps/worker/src/processors/sync/services/sync-updates.service.ts:237-241,644,662,687-691,829-856`
- Test: `apps/worker/src/utils/site-health.spec.ts`
- Test: `apps/worker/src/processors/sync/services/sync-updates.service.spec.ts`

**Interfaces:**
- `probeRemoteHealthOverSsh(executor: RemoteCommandExecutor, rootPath: string, rawUrl: string, phpBin?: string | null): Promise<HybridHealthResult>`
- Validate `phpBin` against `/^\/[a-zA-Z0-9_.\/-]+$/` and shell-quote it; default to `"php"` when absent.

- [ ] **Step 1: Write failing tests in `site-health.spec.ts` and `sync-updates.service.spec.ts`**

Add to `apps/worker/src/utils/site-health.spec.ts`:
```ts
it("uses provided lsphp binary path instead of bare php when checking vendor/autoload.php", async () => {
  // Call probeRemoteHealthOverSsh(executor, "/home/site/public_html", "https://site.test", "/usr/local/lsws/lsphp83/bin/php")
  // Assert command executes `'/usr/local/lsws/lsphp83/bin/php' -r ...`
});
```

Add/update assertion in `apps/worker/src/processors/sync/services/sync-updates.service.spec.ts`:
```ts
// Assert post-update db command is `core update-db --skip-plugins --skip-themes`
// Assert cache flush command is `cache flush --skip-plugins --skip-themes`
```

- [ ] **Step 2: Run targeted tests to verify they fail**

Run:
`pnpm --filter @bedrock-forge/worker test -- site-health.spec sync-updates.service.spec`
Expected: FAIL on `lsphp` command and `--skip-themes` assertions.

- [ ] **Step 3: Implement `phpBin` parameter and `--skip-themes` flags**

1. In `apps/worker/src/utils/site-health.ts:178-206`: accept optional `phpBin?: string | null`, sanitize with `/^\/[a-zA-Z0-9_.\/-]+$/`, and build `const phpCmd = validPhpBin ? quoteShellArg(validPhpBin) : "php";` in `autoloadCheck`.
2. In `apps/worker/src/processors/sync/services/sync-updates.service.ts`:
   - Pass `tgtPrefix.lsphpBin` into `probeHybridHealth(targetExecutor, targetEnv.root_path, targetEnv.url, tgtPrefix.lsphpBin)` at both baseline and post-update checks.
   - Update `line 644` to `wpCli.buildCommand("core update-db --skip-plugins --skip-themes")` and `line 662` to `wpCli.buildCommand("cache flush --skip-plugins --skip-themes")`.

- [ ] **Step 4: Run targeted tests to verify pass**

Run:
`pnpm --filter @bedrock-forge/worker test -- site-health.spec sync-updates.service.spec`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/worker/src/utils/site-health.ts apps/worker/src/utils/site-health.spec.ts apps/worker/src/processors/sync/services/sync-updates.service.ts apps/worker/src/processors/sync/services/sync-updates.service.spec.ts
git commit -m "fix(worker): pass site lsphp to SSH health probe and --skip-themes to sync:updates WP-CLI"
```

---

## Final Verification Gate (Before Moving to DB Protections & Staging Alignment)

- [ ] **Step 5.1:** Run full monorepo lint, tests, and builds from repo root:
  ```bash
  pnpm --filter @bedrock-forge/shared build
  pnpm --filter @bedrock-forge/remote-executor test && pnpm --filter @bedrock-forge/remote-executor build
  pnpm --filter @bedrock-forge/api lint && pnpm --filter @bedrock-forge/api test && pnpm --filter @bedrock-forge/api build
  pnpm --filter @bedrock-forge/worker lint && pnpm --filter @bedrock-forge/worker test && pnpm --filter @bedrock-forge/worker build
  pnpm --filter @bedrock-forge/web lint && pnpm --filter @bedrock-forge/web build
  ```
- [ ] **Step 5.2:** Push commits to `garama feat/safety-preflight-hardening` and verify all `4/4` GitHub CI checks pass on [`PR #146`](https://github.com/garamahq/bedrock-forge/pull/146) (keep unmerged until Staging cleanup & Composer alignment complete).
