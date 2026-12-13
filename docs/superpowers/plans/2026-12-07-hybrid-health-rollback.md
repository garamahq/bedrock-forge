# Hybrid Health Verification & Smart Rollback Implementation Plan

> **For agentic workers:** Execute the plan task-by-task using TDD, strict TypeScript (`AGENTS.md`), and verification before completion. Do not expose credentials or URLs from `.env` in logs.

**Goal:** Ensure post-update site health checks and automatic rollback accurately detect WordPress/Composer breakages even when the target URL is unreachable from the Forge container (e.g., VPN, firewall, IP allowlist, `.ddev.site`) or when the target was already returning errors prior to sync.

**Architecture:** Extend `SiteHealthResult` in `apps/worker/src/utils/site-health.ts` with a typed `failureKind` distinguishing network unreachability from HTTP 5xx / WordPress fatal errors; add a read-only SSH fallback probe (`ssh_loopback` curl + WP-CLI/autoload bootstrap check); and apply a deterministic `shouldRollbackOnHealthDegradation(baseline, post)` decision function inside `SyncUpdatesService` (and optionally `SyncProcessor` / `PluginUpdateProcessor`).

**Tech Stack:** TypeScript (strict), Jest, `@bedrock-forge/remote-executor`, `WpCliBuilder`, curl/PHP on remote target servers.

**Related Files:**
- `apps/worker/src/utils/site-health.ts`
- `apps/worker/src/utils/site-health.spec.ts`
- `apps/worker/src/processors/sync/services/sync-updates.service.ts`
- `apps/worker/src/processors/sync/services/sync-updates.service.spec.ts`

## Global Constraints

- Follow `AGENTS.md`: no `any` / `as any`, explicit return types on public methods, all remote inputs escaped with `shellQuote()`.
- SSH loopback `curl` must validate hostname & port from `new URL(normaliseSiteUrl(rawUrl))` strictly (reject non-http/https or unsafe host characters before constructing `--resolve`).
- Never leave SSH health check failures fatal when a lightweight unit test mocks `executor.execute` with empty stdout (degrade cleanly unless explicit WP fatal/autoload error or 5xx is observed).

## Review Focus

1. **Public vs Private Target Reachability:** When Forge cannot reach `https://staging.example.com` externally (`failureKind: "network"`), the SSH loopback check (`curl --resolve host:port:127.0.0.1`) + WP bootstrap check must still establish a true healthy baseline (`source: "ssh_loopback"`) so a subsequent `500` or fatal PHP error triggers automatic rollback.
2. **Untrusted / Malformed URL Hostnames:** Hostnames passed to `--resolve` must match `/^[a-z0-9.-]+$/i` (no shell metacharacters, brackets only validated for IPv6 or skipped) so `targetEnv.url` cannot inject arguments into `curl`.
3. **Already-Broken Target Before Update:** If `baseline` already has `http_5xx` or `fatal_marker`, log a clear warning before applying updates; still roll back if `post` introduces a `bootstrap_fatal` (`PHP Fatal error` / `Parse error` / broken `vendor/autoload.php`).
4. **Minimal Overhead & Backward Compatibility:** When external `checkSiteHealth(url)` succeeds (`200–499`, no fatal markers), do not run extra SSH loopback `curl` unnecessarily—only run the quick SSH PHP/autoload sanity check or fallback when external HTTP fails with `failureKind === "network"`.
5. **Preserve Existing `sync-updates.service.spec.ts` & `site-health.spec.ts` Contracts:** All existing mocks (`checkSiteHealth` returning `{ healthy: true/false, ... }`) must continue passing cleanly alongside new hybrid failure tests.

---

### Task 1: Classify `SiteHealthResult.failureKind` & Add `evaluateHybridHealth` Helper

**Files:**
- Modify: `apps/worker/src/utils/site-health.ts:12-151`
- Modify: `apps/worker/src/utils/site-health.spec.ts:1-91`

**Interfaces:**
- Produces:
  - `SiteHealthFailureKind = "http_5xx" | "fatal_marker" | "network" | "invalid_url" | "bootstrap_fatal"`
  - `HybridHealthSource = "external" | "ssh_loopback" | "wp_bootstrap"`
  - `HybridHealthResult` (`SiteHealthResult & { source: HybridHealthSource }`)
  - `probeRemoteHealthOverSsh(executor, wpCorePath, rawUrl): Promise<HybridHealthResult>`
  - `shouldRollbackOnHealthDegradation(baseline: HybridHealthResult | null, post: HybridHealthResult | null): { rollback: boolean; reason?: string }`

- [ ] **Step 1 (TDD Red):** Add failing unit tests in `apps/worker/src/utils/site-health.spec.ts` covering:
  - `checkSiteHealth` sets `failureKind: "http_5xx"` on 500, `"fatal_marker"` on fatal markers, `"network"` on fetch rejection/abort, `"invalid_url"` on invalid URL.
  - `probeRemoteHealthOverSsh` detects local loopback HTTP `500` or PHP fatal markers via mocked `executor.execute`.
  - `probeRemoteHealthOverSsh` rejects unsafe hostnames without invoking `curl --resolve`.
  - `shouldRollbackOnHealthDegradation` returns `{ rollback: true }` when healthy baseline (external or SSH loopback) degrades to unhealthy post-update, AND when an already-degraded site breaks `bootstrap_fatal`.
- [ ] **Step 2:** Run `pnpm --filter @bedrock-forge/worker test -- site-health` and verify tests fail before implementation.
- [ ] **Step 3:** Implement `failureKind`, `probeRemoteHealthOverSsh`, and `shouldRollbackOnHealthDegradation` in `apps/worker/src/utils/site-health.ts`.
- [ ] **Step 4:** Run `pnpm --filter @bedrock-forge/worker test -- site-health` and confirm all tests pass.

---

### Task 2: Integrate Hybrid Health & Smart Rollback in `SyncUpdatesService`

**Files:**
- Modify: `apps/worker/src/processors/sync/services/sync-updates.service.ts:209-218, 613-638`
- Modify: `apps/worker/src/processors/sync/services/sync-updates.service.spec.ts`

**Interfaces:**
- Consumes: `probeRemoteHealthOverSsh`, `shouldRollbackOnHealthDegradation`, `checkSiteHealth`

- [ ] **Step 1 (TDD Red):** Add failing tests in `apps/worker/src/processors/sync/services/sync-updates.service.spec.ts`:
  - External `checkSiteHealth` fails with `failureKind: "network"` (e.g., protected `.ddev.site` / VPN), SSH fallback returns healthy `200` before update, then `500` after update → `SyncUpdatesService` **automatically rolls back**.
  - Target returns `500` before update (`http_5xx`) and `bootstrap_fatal` after update → **automatically rolls back**.
  - Target returns `network` both externally and no local webserver is listening on SSH loopback, while PHP `vendor/autoload.php` + `wp core` bootstrap succeeds → completes with warning instead of false rollback.
- [ ] **Step 2:** Run `pnpm --filter @bedrock-forge/worker test -- sync-updates` to observe new test failures.
- [ ] **Step 3:** Update `SyncUpdatesService.probeHealthSafe` to run `checkSiteHealth(url)` first and fall back to `probeRemoteHealthOverSsh` whenever `failureKind === "network"`, then evaluate post-update health using `shouldRollbackOnHealthDegradation(baselineHealth, postHealth)` and log the exact probe source (`external` vs `ssh_loopback` / `wp_bootstrap`).
- [ ] **Step 4:** Run `pnpm --filter @bedrock-forge/worker test -- sync-updates` and verify all tests pass.

---

### Task 3: Full Verification & Live `sim-target` Simulation

**Files:**
- No code changes unless bugs surface.

- [ ] **Step 1:** Run full worker suite & build:
  `pnpm --filter @bedrock-forge/worker lint && pnpm --filter @bedrock-forge/worker test && pnpm --filter @bedrock-forge/worker build`
- [ ] **Step 2:** Rebuild local `forge` container (`docker compose -f docker-compose.yml -f docker-compose.build.yml build --build-arg INSTALL_CHROMIUM=false forge && docker compose up -d --wait forge`).
- [ ] **Step 3:** Test live E2E scenario on `sim-target` where Target URL is unreachable externally (`http://localhost:58082` vs blocked host / loopback) and transitions `200` → `500` fatal error after update, confirming automatic rollback triggers cleanly, then clean up temporary QA fixtures.
