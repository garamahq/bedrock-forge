# Fatal Error Detection & `plugin:manage` Auto-Rollback Implementation Plan

> **For agentic workers:** Execute the plan task by task using the host tools. Steps use checkbox (`- [ ]`) syntax for tracking. Delegate only when requested by the user or required by applicable host instructions.

**Goal:** Ensure Bedrock Forge immediately detects and recovers from broken plugin releases (such as `metform 4.3.8` returning `HTTP 200` with `<b>Fatal error</b>:`) during manual plugin management (`plugin:manage`), scheduled plugin updates (`plugin:scheduled-update`), and ongoing uptime checks (`MonitorProcessor`).

**Architecture:** Extend `apps/worker/src/utils/site-health.ts` and `processor-utils.ts` with a shared WordPress bootstrap probe (`probeWpBootstrap` without `--skip-plugins`), a bounded streaming fatal-marker matcher (`createFatalMarkerScanner`), and shared `didComposerMutatePackages` / ownership restoration (`fixCyberPanelOwnership`). Wire baseline/post health + bootstrap checks and automatic snapshot rollback into `PluginScanProcessor.processManage` (`plugin:manage`), and add additive `last_is_up` / `last_error` columns on `Monitor` (`prisma/schema.prisma` + `isMonitorWorking` in `packages/shared`) so `HTTP 200` PHP fatals propagate accurately across `MonitorProcessor`, API queries, notifications, and the Web UI.

**Tech Stack:** TypeScript 5 (strict), NestJS 11, BullMQ + Redis, Prisma 7 + PostgreSQL 16, PHP 7.4–8.4 (`lsphp`), WP-CLI, React 19 + TanStack Query, Jest + Vitest.

---

## Global Constraints

- Follow `AGENTS.md`: strict TypeScript (zero `any` / `as any`), explicit return types on API & Worker service/repository methods, Controller → Service → Repository boundaries preserved.
- Never duplicate `FATAL_ERROR_MARKERS`, `didComposerMutatePackages`, or monitor status helpers — import them from `site-health.ts`, `processor-utils.ts`, and `@bedrock-forge/shared`.
- Preserve `O(1)` streaming memory bounds in `MonitorProcessor.checkHttp`: request uncompressed responses (`Accept-Encoding: identity`), gate fatal-marker scanning on non-`3xx` textual responses (`text/*`, `application/xhtml+xml`, or absent `content-type`), and never buffer full HTTP response bodies (`>64 KB` fatal prefix cap when `!keyword`, bounded tail overlap during `keyword` scan).
- Schema changes on `Monitor` (`last_is_up`, `last_error`) must be additive nullable columns so `prisma migrate deploy` (run automatically by `entrypoint.sh` during `./deploy.sh`) succeeds with zero downtime and preserves fallback behavior for legacy `NULL` rows.
- Never expose credentials, tokens, or `.env` secrets in logs, error details, or `Monitor.last_error`.
- All remote paths and arguments must use `shellQuote()` and preserve site ownership (`fixCyberPanelOwnership(..., { preserveExecutable: true, preservePrivateFiles: true })`).

## Review Focus

1. **False rollback when fixing an already-broken site:** If a site already has a PHP fatal error *before* `plugin:manage` (`baselineBootstrap.healthy === false` and `baselineHealth.healthy === false`) and the operator runs `deactivate`, `delete`, or `update` to repair it, `processManage` must NOT roll back the repair attempt if the site remains broken or becomes healthy.
2. **LiteSpeed / CDN caching hiding fatal errors from HTTP:** `checkSiteHealth(env.url)` alone can receive a cached `HTTP 200` homepage while `wp-admin` or uncached requests throw a PHP fatal error; running `probeWpBootstrap` (`wp eval 'echo "WP_BOOTSTRAP_OK";'` *without* `--skip-plugins` using `lsphp`) verifies all active plugins actually load cleanly.
3. **Chunk-split fatal markers, gzip evasion, & memory safety in `MonitorProcessor`:** `checkHttp` must send `Accept-Encoding: identity` (so LiteSpeed/Cloudflare gzip/brotli responses cannot hide fatal HTML), skip non-textual (`image/*`, `application/json`, `application/octet-stream`, etc.) and `3xx` redirect bodies, detect markers like `"<b>Fatal error</b>:"` split across TCP chunks in `res.on("data")`, and destroy large healthy streams at `64 KB` (`!keyword`) without unbounded buffering.
4. **Duplicate `monitor.down` alert spam & stuck DOWN UI on `HTTP 200 + fatal`:** Recording `last_status: 200` while `is_up: false` causes `isHttpStatusWorking(200)` to return `true` on subsequent runs and in Dashboard/Projects/Monitors UIs; `prevIsUp`, API repositories (`dashboard.repository.ts`, `projects.repository.ts`), and Web UIs must check `isMonitorWorking({ last_status, last_is_up })` first and fall back to `isHttpStatusWorking(last_status)` only when `last_is_up == null` (and `ProjectsRepository` `coverage === "down"` must treat `301`/`302`/`304` redirects accurately alongside `last_is_up: false`).
5. **Pre-resolve Composer failure & non-Composer `update`/`delete` inside `plugin:manage`:** When `composer update` fails during dependency/repo resolution *before* mutating packages, rollback must pass `--skip-install=1` to `composer-manager.php --action=restore` (via shared `didComposerMutatePackages`) so drifted files are never silently downgraded; for `useComposer === false` manual `update`/`delete`, rollback cannot restore files automatically so it must fail loudly before dispatching `plugin:scan` and direct the operator to the pre-flight safety backup.

---

### Task 1: Shared WP Bootstrap Probe, Streaming Fatal Scanner & `didComposerMutatePackages`

**Files:**
- Modify: `apps/worker/src/utils/site-health.ts`
- Modify: `apps/worker/src/utils/processor-utils.ts`
- Modify: `apps/worker/src/processors/plugin-update/plugin-update.processor.ts:20,331,495-499`
- Test: `apps/worker/src/utils/site-health.spec.ts`
- Test: `apps/worker/src/utils/processor-utils.spec.ts`

**Interfaces:**
- Produces in `apps/worker/src/utils/site-health.ts`:
  - `export const MAX_MONITOR_FATAL_SCAN_BYTES = 64 * 1024;`
  - `export interface FatalMarkerScanner { push(chunkText: string): string | null; finish(): string | null; }`
  - `export function createFatalMarkerScanner(): FatalMarkerScanner`
  - `export async function probeWpBootstrap(executor: RemoteCommandExecutor, wpPath: string, timeoutMs?: number): Promise<HybridHealthResult>` (builds command via `WpCliBuilder.create(executor, wpPath)` and executes `eval 'echo "WP_BOOTSTRAP_OK";'` *without* `--skip-plugins`; returns `healthy: true, source: "wp_bootstrap"` only when exit code is `0` and stdout contains `WP_BOOTSTRAP_OK` without fatal markers, otherwise `healthy: false, failureKind: "bootstrap_fatal"` with extracted fatal reason).
- Produces in `apps/worker/src/utils/processor-utils.ts`:
  - `export function didComposerMutatePackages(output: string): boolean` (moved from `plugin-update.processor.ts` and re-exported in `plugin-update.processor.ts` if external specs import it, or imported directly).

- [ ] **Step 1: Write failing unit tests in `site-health.spec.ts` and `processor-utils.spec.ts`**
  - In `apps/worker/src/utils/site-health.spec.ts`:
    - `createFatalMarkerScanner` detects `"<b>Fatal error</b>:"` split across `"prefix <b>Fatal"` and `" error</b>: Uncaught Error"`.
    - `createFatalMarkerScanner` returns `null` for clean HTML split across chunks.
    - `probeWpBootstrap` returns `{ healthy: true, source: "wp_bootstrap" }` when `wp eval 'echo "WP_BOOTSTRAP_OK";'` prints `WP_BOOTSTRAP_OK` and exits `0`.
    - `probeWpBootstrap` returns `{ healthy: false, failureKind: "bootstrap_fatal", source: "wp_bootstrap" }` when stdout/stderr prints `Fatal error: Uncaught Error: Class "MetForm\\Core\\Forms\\Duplicator" not found` even with `code: 255` or `code: 0` missing `WP_BOOTSTRAP_OK`.
  - In `apps/worker/src/utils/processor-utils.spec.ts`:
    - `didComposerMutatePackages` returns `false` on `"Your requirements could not be resolved"` and `true` on `"Upgrading wpackagist-plugin/metform (4.3.8 => 4.3.9)"`.
- [ ] **Step 2: Run targeted utils tests to confirm failure**
  - Run: `pnpm --filter @bedrock-forge/worker test -- site-health.spec processor-utils.spec`
  - Expected: FAIL (`createFatalMarkerScanner`, `probeWpBootstrap`, `didComposerMutatePackages` not exported).
- [ ] **Step 3: Implement shared helpers in `site-health.ts`, `processor-utils.ts`, and wire into `plugin-update.processor.ts`**
  - Implement `createFatalMarkerScanner` using `FATAL_ERROR_MARKERS` and `maxOverlap = Math.max(...FATAL_ERROR_MARKERS.map((m) => m.length)) - 1`.
  - Implement `probeWpBootstrap` using `WpCliBuilder.create(executor, wpPath)` (which automatically uses site `lsphp` and `sudo -u <owner>` without `--skip-plugins`) and extracts concise fatal message (redacting nothing sensitive since only PHP exception/path is present).
  - Move `didComposerMutatePackages` into `processor-utils.ts` and import/re-export it in `plugin-update.processor.ts`.
- [ ] **Step 4: Run targeted tests to verify pass**
  - Run: `pnpm --filter @bedrock-forge/worker test -- site-health.spec processor-utils.spec plugin-update`
  - Expected: PASS.
- [ ] **Step 5: Commit**
  - `git add apps/worker/src/utils/site-health.ts apps/worker/src/utils/site-health.spec.ts apps/worker/src/utils/processor-utils.ts apps/worker/src/utils/processor-utils.spec.ts apps/worker/src/processors/plugin-update/plugin-update.processor.ts`
  - `git commit -m "refactor(worker): extract shared WP bootstrap probe, fatal scanner, and Composer mutation detector"`

---

### Task 2: Health Checks, WP Bootstrap Verification, Ownership Fix & Auto-Rollback in `plugin:manage`

**Files:**
- Modify: `apps/worker/src/processors/plugin-scan/plugin-scan.processor.ts:333-766`
- Modify: `apps/worker/src/processors/plugin-update/plugin-update.processor.ts:281-365` (add `fixCyberPanelOwnership` after update-all & rollback)
- Test: `apps/worker/src/processors/plugin-scan/plugin-scan.processor.spec.ts`
- Test: `apps/worker/src/processors/plugin-update/plugin-update.health-rollback.spec.ts`

**Interfaces:**
- Consumes: `checkSiteHealth`, `probeRemoteHealthOverSsh`, `probeWpBootstrap`, `shouldRollbackOnHealthDegradation`, `describeHealth` from `../../utils/site-health`, `resolveSitePhpBinary`, `fixCyberPanelOwnership`, `didComposerMutatePackages` from `../../utils/processor-utils`.
- Behavior in `PluginScanProcessor.processManage`:
  - `protected checkHealth(url: string): Promise<SiteHealthResult>` and `protected sleep(ms: number): Promise<void>` (matching `PluginUpdateProcessor` for clean unit-test subclassing without real network/delays).
  - Queue reuse for follow-up scan: when dispatching `plugin-scan:run` after a successful `manage` action, reuse injected `this.pluginScansQueue` when present (falling back to creating & closing a transient `Queue(QUEUES.PLUGIN_SCANS, ...)` only when optional injection is undefined), and execute this enqueue **only after** post-mutation health verification passes (rollback throws *before* queuing a follow-up `plugin:scan` job).
  - When `action !== "read"`:
    1. Capture `baselineHealth` (external + SSH loopback fallback if `network` error) and `baselineBootstrap = await probeWpBootstrap(executor, wpPath)`.
    2. When `useComposer === true`: resolve `composerPhpBin = await resolveSitePhpBinary(executor, env.root_path, ["json", "curl", "zip"])`, run `composer-manager.php --action=snapshot --snapshot=<dir>` before running `composer` mutation, and clean up `/tmp/bf_composer_*` in `finally`.
    3. If `useComposer && manageResult.code !== 0`: run rollback (`--action=restore` + `--skip-install=1` when `!didComposerMutatePackages(...)`), run `fixCyberPanelOwnership(...)`, and throw before follow-up `plugin:scan`.
    4. After `manageResult.code === 0`:
       - When `useComposer === true`: run `fixCyberPanelOwnership(executor, env.root_path, tracker, { preserveExecutable: true, preservePrivateFiles: true }).catch(() => undefined)`.
       - Run `postBootstrap = await probeWpBootstrap(executor, wpPath)` and `postHealth = env.url ? await this.checkHealthWithRetry(env.url) : null`.
       - Determine degradation:
         - `bootstrapDegraded = baselineBootstrap.healthy && !postBootstrap.healthy`
         - `httpDegraded = shouldRollbackOnHealthDegradation(baselineHealth ? { ...baselineHealth, source: "external" } : null, postHealth ? { ...postHealth, source: "external" } : null).rollback`
       - If `bootstrapDegraded || httpDegraded`:
         - If `useComposer === true`: restore Composer snapshot (`--action=restore`) + `fixCyberPanelOwnership(...)`, re-probe health after rollback, log step `"Post-rollback site health check"`, and throw `new Error("Plugin ${action} broke the site (${reason}) and was rolled back")`.
         - Else if `action === "activate" && slug`: deactivate the newly activated plugin (`wp plugin deactivate <slug> --skip-plugins --path=<wpPath>`), re-probe health after rollback, log step `"Post-rollback site health check"`, and throw `new Error("Plugin ${action} broke the site (${reason}) and was rolled back")`.
         - Else (`useComposer === false` manual `update` / `delete` — no Composer snapshot exists): log a clear error step explaining automatic file rollback is unavailable for non-Composer `update`/`delete` and throw `new Error("Plugin ${action} broke the site (${reason}); automatic rollback is unavailable for non-Composer operations — restore from the pre-flight safety backup")`.
  - Additional unit tests required in `apps/worker/src/processors/plugin-scan/plugin-scan.processor.spec.ts`:
    - Verify `useComposer === false` manual `update` that breaks `postBootstrap` throws with pre-flight safety backup guidance and does NOT enqueue `plugin-scan:run`.
    - Verify injected `pluginScansQueue.add` is reused instead of instantiating a transient `Queue` when present.

- [ ] **Step 1: Write failing unit tests in `plugin-scan.processor.spec.ts` and `plugin-update.health-rollback.spec.ts`**
  - In `apps/worker/src/processors/plugin-scan/plugin-scan.processor.spec.ts`:
    1. `snapshots Composer state with lsphp(curl,zip), restores ownership, verifies WP bootstrap + HTTP, and completes when healthy` (`update-all`).
    2. `rolls back update-all via composer-manager restore and fails job when site returns HTTP 200 with "<b>Fatal error</b>:" after update` (simulating `metform 4.3.8`).
    3. `rolls back update-all via composer-manager restore when wp eval bootstrap probe fails even if HTTP 200 is cached`.
    4. `passes --skip-install=1 during rollback when composer update-all fails before mutating packages`.
    5. `does NOT roll back when baseline bootstrap/health was already fatal before a repair action (e.g. update or deactivate fixing a broken site)`.
    6. `deactivates plugin automatically when plugin activate triggers a WP bootstrap fatal error`.
  - In `apps/worker/src/processors/plugin-update/plugin-update.health-rollback.spec.ts`:
    - Assert `fixCyberPanelOwnership` is invoked after `update-all` completes (and after rollback) so scheduled updates never leave `root`-owned files.
- [ ] **Step 2: Run targeted tests to verify they fail**
  - Run: `pnpm --filter @bedrock-forge/worker test -- plugin-scan.processor.spec plugin-update.health-rollback.spec`
  - Expected: FAIL (`snapshot` / `rollback` / `probeWpBootstrap` / `fixCyberPanelOwnership` missing in `processManage`).
- [ ] **Step 3: Implement pre/post health, WP bootstrap probe, ownership fix, and rollback in `PluginScanProcessor.processManage` and `PluginUpdateProcessor`**
  - Update `apps/worker/src/processors/plugin-scan/plugin-scan.processor.ts` and `apps/worker/src/processors/plugin-update/plugin-update.processor.ts`.
  - Ensure `composer` commands in `processManage` use `resolveSitePhpBinary(executor, env.root_path, ["json", "curl", "zip"])`, and `/tmp/composer_mgr_*` + `/tmp/bf_composer_snapshot_*` are always removed in `finally`.
- [ ] **Step 4: Run worker tests to verify pass**
  - Run: `pnpm --filter @bedrock-forge/worker test -- plugin-scan plugin-update`
  - Expected: PASS.
- [ ] **Step 5: Commit**
  - `git add apps/worker/src/processors/plugin-scan/plugin-scan.processor.ts apps/worker/src/processors/plugin-scan/plugin-scan.processor.spec.ts apps/worker/src/processors/plugin-update/plugin-update.processor.ts apps/worker/src/processors/plugin-update/plugin-update.health-rollback.spec.ts`
  - `git commit -m "feat(worker): add pre/post health checks, WP bootstrap probe, ownership fix, and auto-rollback to plugin:manage"`

---

### Task 3: Schema (`Monitor.last_is_up` / `last_error`) & Streaming Fatal Detection in `MonitorProcessor`

**Files:**
- Modify: `prisma/schema.prisma:411-439` + new migration in `prisma/migrations/`
- Modify: `packages/shared/src/types.ts:159-182`
- Modify: `apps/worker/src/processors/monitor/monitor.processor.ts`
- Test: `apps/worker/src/processors/monitor/monitor.processor.spec.ts`

**Interfaces:**
- Schema additions on `Monitor`:
  - `last_is_up Boolean?`
  - `last_error String?`
- Shared helper in `packages/shared/src/types.ts`:
  ```ts
  export function isMonitorWorking(monitor: {
    last_status: number | null | undefined;
    last_is_up?: boolean | null | undefined;
  }): boolean {
    if (monitor.last_is_up !== null && monitor.last_is_up !== undefined) {
      return monitor.last_is_up;
    }
    return isHttpStatusWorking(monitor.last_status);
  }
  ```
- `MonitorProcessor`:
  - `HttpCheckResult` adds `fatalMarker?: string | null`.
  - `checkHttp` sends `headers: { "Accept-Encoding": "identity", "User-Agent": "BedrockForge-Monitor/1.0" }` on `mod.get(...)` so CDNs/proxies (LiteSpeed/Cloudflare) do not serve gzip/brotli-compressed HTML that would hide PHP fatal strings from UTF-8 scanning.
  - Fatal-marker scanning guard: only stream-scan chunks when `!isRedirectStatus(res.statusCode)` (skip `3xx` redirects where there is no meaningful app body) and `isTextualContentType(res.headers["content-type"])` (`true` when header is absent, `text/*`, or `application/xhtml+xml`; skip `image/*`, `application/json`, `application/octet-stream`, etc.). When scanning is skipped and `!keyword`, destroy `res` immediately after headers.
  - When scanning applies, `checkHttp` streams response chunks through `createFatalMarkerScanner()` up to `MAX_MONITOR_FATAL_SCAN_BYTES` (`64 * 1024`) when `!keyword` (destroying the stream as soon as a fatal marker hits or `bytesRead >= 64 KB`), and scans chunks in parallel when `keyword` is configured — keeping `body: ""` (zero full-body buffering).
  - `isUp = isHttpStatusWorking(statusCode) && !fatalMarker`.
  - `prevIsUp` resolves `monitor.last_is_up` first (falling back to `isHttpStatusWorking(monitor.last_status)` when `last_is_up == null`).
  - `monitor.update` writes `last_is_up: isUp` and ``last_error: !isUp && fatalMarker ? `Fatal error marker found: "${fatalMarker}"` : null``.
  - `monitorLog` (`down`) message uses `Fatal PHP/WordPress error on HTTP ${statusCode}: ${fatalMarker}` when `fatalMarker` is present; `dispatchNotification("monitor.down", ...)` includes `fatalMarker` when present.
  - Prisma deployment note: `last_is_up Boolean?` and `last_error String?` are additive nullable columns on `Monitor`; `entrypoint.sh` executes `prisma migrate deploy` on deploy without breaking existing `NULL` rows.
  - Additional unit tests required in `apps/worker/src/processors/monitor/monitor.processor.spec.ts`:
    - Verify `mod.get` receives `headers: { "Accept-Encoding": "identity", ... }`.
    - Verify `HTTP 200` with `content-type: application/json` or `image/png` containing fatal-like text skips fatal-marker scanning and immediately destroys the response stream when `!keyword` (preserving `#106` behavior for non-HTML/redirect responses).

- [ ] **Step 1: Update `prisma/schema.prisma`, generate migration & Prisma client, and add `isMonitorWorking` to `packages/shared/src/types.ts`**
  - Add `last_is_up Boolean?` and `last_error String?` to `model Monitor`.
  - Run: `pnpm db:generate` (and create SQL migration via `npx prisma migrate dev --name add_monitor_last_is_up_and_error --create-only` or `migrate dev` on local Postgres).
  - Export `isMonitorWorking` in `packages/shared/src/types.ts` and rebuild `@bedrock-forge/shared` (`pnpm --filter @bedrock-forge/shared build`).
- [ ] **Step 2: Write failing unit tests in `apps/worker/src/processors/monitor/monitor.processor.spec.ts`**
  - Update `"destroys response stream immediately on availability-only checks without buffering body"` (`#106`) to verify:
    1. Availability-only check stops reading & calls `mockRes.destroy()` at `MAX_MONITOR_FATAL_SCAN_BYTES` (`64 KB`) while keeping `result.body === ""` and `result.fatalMarker === null`.
    2. Availability-only check detects `"<b>Fatal error</b>:"` split across chunks on `HTTP 200` and calls `mockRes.destroy()` immediately on match (`result.fatalMarker === "<b>Fatal error</b>:"`).
  - Add `MonitorProcessor.process` integration tests:
    1. Marks monitor `is_up: false`, stores `last_status: 200`, `last_is_up: false`, `last_error`, creates `monitorLog` (`event_type: "down"`) naming `"<b>Fatal error</b>:"`, and fires `monitor.down` on `up → down` transition when `HTTP 200` returns a fatal marker.
    2. Does NOT fire duplicate `monitor.down` when `last_status === 200` and `last_is_up === false` on subsequent checks while fatal persists.
    3. Fires `monitor.up` recovery and clears `last_error: null` / sets `last_is_up: true` when the fatal marker disappears.
- [ ] **Step 3: Run monitor tests to verify failure**
  - Run: `pnpm --filter @bedrock-forge/worker test -- monitor.processor.spec`
  - Expected: FAIL on new fatal-marker and `last_is_up` assertions.
- [ ] **Step 4: Implement streaming fatal-marker detection and `last_is_up` / `last_error` persistence in `MonitorProcessor`**
  - Modify `apps/worker/src/processors/monitor/monitor.processor.ts` cleanly using `createFatalMarkerScanner` and `MAX_MONITOR_FATAL_SCAN_BYTES` from `../../utils/site-health`.
- [ ] **Step 5: Run monitor tests to verify pass**
  - Run: `pnpm --filter @bedrock-forge/worker test -- monitor.processor.spec`
  - Expected: PASS.
- [ ] **Step 6: Commit**
  - `git add prisma/ packages/shared/ apps/worker/src/processors/monitor/`
  - `git commit -m "feat(monitors,shared,prisma): detect PHP/WP fatal error markers on HTTP 200 responses"`

---

### Task 4: Propagate `isMonitorWorking` & `last_error` Across API and Web UI

**Files:**
- Modify: `apps/api/src/modules/dashboard/dashboard.repository.ts`
- Modify: `apps/api/src/modules/dashboard/dashboard.service.ts`
- Modify: `apps/api/src/modules/projects/projects.repository.ts`
- Modify: `apps/web/src/pages/MonitorsPage.tsx`
- Modify: `apps/web/src/pages/MonitorDetailPage.tsx`
- Modify: `apps/web/src/pages/ProjectsPage.tsx`
- Modify: `apps/web/src/pages/DashboardPage.tsx`
- Test: `apps/api/src/modules/dashboard/dashboard.service.spec.ts`
- Test: `apps/api/src/modules/dashboard/dashboard.repository.spec.ts` (create if absent)
- Test: `apps/api/src/modules/projects/projects.repository.spec.ts` (create if absent)
- Test: `apps/web/src/pages/MonitorsPage.spec.tsx` (or nearest web spec)

**Interfaces:**
- Consumes: `isMonitorWorking` from `@bedrock-forge/shared`.
- `dashboard.repository.ts`:
  - Select `last_is_up: true` and `last_error: true` wherever `last_status` is selected (including monitor stats and problem-monitors select).
  - Problem-monitors filter: replace `!isHttpStatusWorking(m.last_status)` with `!isMonitorWorking(m)`.
  - Problem-monitors description: format ``monitor.last_error ? `${monitor.environment.url} — ${monitor.last_error}` : `${monitor.environment.url} — HTTP ${monitor.last_status}` ``.
- `projects.repository.ts`:
  - Select `last_is_up: true` and `last_error: true` in project monitor summary select.
  - `coverage === "down"` Prisma filter: replace `{ enabled: true, last_status: { not: 200 } }` with `{ enabled: true, OR: [{ last_is_up: false }, { last_is_up: null, last_status: { notIn: [200, 301, 302, 304] } }] }` so `HTTP 200 + fatal` monitors match `down` and legacy `301`/`302`/`304` redirects are not misclassified as down.
- Web UI: replace `isHttpStatusWorking(m.last_status)` monitor health badges with `isMonitorWorking(m)` and display `m.last_error` clearly in `MonitorsPage` / `MonitorDetailPage` when a site returned `HTTP 200` with a fatal error.

- [ ] **Step 1: Write failing API & Web tests for `last_is_up: false` on `HTTP 200`**
  - In `apps/api/src/modules/dashboard/dashboard.service.spec.ts`: add test verifying `{ last_status: 200, last_is_up: false, uptime_pct: "95.0" }` is counted in `downMonitors` (not `upMonitors`).
  - Add unit test in `dashboard.repository.spec.ts`: verify problem detection treats `{ last_status: 200, last_is_up: false, last_error: 'Fatal error marker found: "<b>Fatal error</b>:"' }` as a problem and includes `last_error` in the problem `description`.
  - Add unit test in `projects.repository.spec.ts`: verify `coverage: "down"` builds the Prisma `where` clause `{ enabled: true, OR: [{ last_is_up: false }, { last_is_up: null, last_status: { notIn: [200, 301, 302, 304] } }] }`.
  - Add/update Web unit test verifying a monitor with `{ last_status: 200, last_is_up: false, last_error: 'Fatal error marker found: "<b>Fatal error</b>:"' }` renders as Down/Fatal rather than Up/Healthy.
- [ ] **Step 2: Run targeted API & Web tests to confirm failure**
  - Run: `pnpm --filter @bedrock-forge/api test -- dashboard.service.spec dashboard.repository.spec projects.repository.spec`
  - Expected: FAIL (`isHttpStatusWorking(200)` treats it as up; old Prisma filter omits `last_is_up: false`).
- [ ] **Step 3: Update API repositories/services and Web UI pages to use `isMonitorWorking` and surface `last_error`**
  - Update `dashboard.repository.ts`, `dashboard.service.ts`, `projects.repository.ts`, `MonitorsPage.tsx`, `MonitorDetailPage.tsx`, `ProjectsPage.tsx`, and `DashboardPage.tsx`.
- [ ] **Step 4: Run full monorepo verification**
  - Run:
    ```bash
    pnpm --filter @bedrock-forge/shared build
    pnpm --filter @bedrock-forge/api lint && pnpm --filter @bedrock-forge/api test && pnpm --filter @bedrock-forge/api build
    pnpm --filter @bedrock-forge/worker lint && pnpm --filter @bedrock-forge/worker test && pnpm --filter @bedrock-forge/worker build
    pnpm --filter @bedrock-forge/web lint && pnpm --filter @bedrock-forge/web test && pnpm --filter @bedrock-forge/web build
    ```
  - Expected: ALL checks pass with zero errors.
- [ ] **Step 5: Commit**
  - `git add apps/api/ apps/web/`
  - `git commit -m "feat(api,web): surface HTTP 200 fatal monitor outages via isMonitorWorking and last_error"`
