# Composer Validation & Error/Exception UX Implementation Plan

> **For agentic workers:** Execute the plan task by task using the host tools. Steps use checkbox (`- [ ]`) syntax for tracking. Delegate only when requested by the user or required by applicable host instructions.

**Goal:** Validate `composer.json` syntax and schema before any Compare or Composer Updates Sync action runs, and upgrade backend exception envelopes plus frontend inline/toast/job-progress error presentation across Bedrock Forge.

**Architecture:** Preserve `HttpExceptionFilter` backward compatibility (`statusCode`, `timestamp`, `path`, `message`) while optionally forwarding typed `code` and `details` fields; add pre-flight `json_decode` + `composer validate` checks into `updates-compare.php` and `composer-updates-sync.php` with structured JSON diagnostics; extend the existing `error-explanation.tsx` parser (never duplicating it) and add a reusable `<ErrorCallout />` component used by `UpdatesSyncPanel`, `JobProgressPanel`, and `SyncHistoryRow`.

**Tech Stack:** TypeScript strict (`AGENTS.md`), NestJS, PHP 7.1+/8.x CLI, Composer 2.x, React + TanStack Query, Vitest & Jest.

**Related Files:**
- `apps/api/src/common/filters/http-exception.filter.ts`
- `apps/api/src/modules/sync/sync-updates.service.ts`
- `apps/worker/scripts/updates-compare.php`
- `apps/worker/scripts/composer-updates-sync.php`
- `apps/worker/src/processors/sync/services/sync-updates.service.ts`
- `apps/web/src/lib/error-explanation.tsx`
- `apps/web/src/pages/project-detail/sync/hooks.ts`
- `apps/web/src/pages/project-detail/sync/components/UpdatesSyncPanel.tsx`
- `apps/web/src/pages/project-detail/sync/components/JobProgressPanel.tsx`
- `apps/web/src/pages/project-detail/sync/components/SyncHistoryRow.tsx`

## Global Constraints

- Follow `AGENTS.md`: no `any` or `as any`, explicit return types on API/Worker services, never expose secrets, private keys, tokens, or raw `.env` values in exception `details` or UI error callouts.
- Preserve existing API error response keys (`statusCode`, `timestamp`, `path`, `message`) so no existing client breaks; `code` and `details` are additive optional properties.
- Never parse errors blindly from raw strings alone when typed `code`/`details` are available; always fall back cleanly to string classification for WebSocket/queue errors (`jobDone.message`, `row.last_error`).
- Ensure PHP `composer validate` runs read-only with `--no-check-publish --no-interaction --no-ansi` so private Bedrock projects (`no version`, `path`/`vcs` repos) do not fail unnecessarily on Packagist-publishing metadata.
- Keep toast descriptions scannable (`<= 3` short lines + expandable/copyable technical details inside inline callouts instead of dumping multi-kilobyte Composer stacks into toasts).

## Review Focus

1. **Invalid JSON Syntax in `composer.json`:** A trailing comma or unescaped quote on Source or Target must fail `Compare Versions` and `Updates Sync` immediately with exact file (`source` vs `target`), JSON syntax error (`json_last_error_msg()`), and line/snippet context—instead of silently returning `isBedrock: false`.
2. **Composer Schema vs Non-Blocking Warnings:** `composer validate --no-check-publish` exit codes distinguish fatal schema/dependency errors (exit `2` or `3`) from non-fatal warnings like missing `description`/`license` or `composer.lock` out-of-sync (`warnings[]` instead of hard blocking Compare).
3. **Lock/Sync Pre-Mutating Abort:** If Target or Source `composer.json` fails validation, `composer-updates-sync.php` must abort **before** overwriting Target `composer.json` / `composer.lock` or creating/mutating packages, leaving Target untouched.
4. **Long Multi-Line Composer / SSH Output in UI:** Raw Composer conflict text (`Your requirements could not be resolved...`) or rollback errors must show a clear human headline ("What failed" + "Why" + "How to fix") by default, with a collapsible "Technical details / Copy" section inside inline callouts and `JobProgressPanel`.
5. **Sensitive Data Redaction:** Exception `details` and sanitized error messages must strip `Authorization` headers, `ghp_`/`github_pat_` tokens, SSH private key blocks, and query credentials in repo URLs (`https://user:token@github.com/...`).

---

### Task 1: Forward Typed `code` & `details` in `HttpExceptionFilter` + Shared Error Redactor

**Files:**
- Modify: `apps/api/src/common/filters/http-exception.filter.ts:15-53`
- Create: `apps/api/src/common/filters/http-exception.filter.spec.ts`
- Modify: `packages/shared/src/types.ts` (add optional `ErrorCode` union / constants if shared with web)

**Interfaces:**
- Produces HTTP JSON payload:
  `{ statusCode: number; timestamp: string; path: string; message: string | string[]; code?: string; details?: Record<string, unknown> }`
- Consumes NestJS `HttpException.getResponse()` objects containing `{ message, code?, details? }`.

- [ ] **Step 1 (TDD Red):** Create `apps/api/src/common/filters/http-exception.filter.spec.ts` testing:
  - Plain `BadRequestException("oops")` preserves `{ statusCode: 400, timestamp, path, message: "oops" }` without `code`/`details`.
  - Structured `BadRequestException({ message: "Invalid composer.json", code: "COMPOSER_INVALID_JSON", details: { env: "target", jsonError: "Syntax error" } })` includes `code` and `details` in response JSON.
  - Token-bearing URLs (`https://oauth2:ghp_secret@github.com/org/repo.git`) inside `message` or `details` are redacted (`https://***@github.com/...`).
- [ ] **Step 2:** Run `pnpm --filter @bedrock-forge/api test -- http-exception.filter` to verify test fails (`code` & `details` currently omitted).
- [ ] **Step 3:** Update `HttpExceptionFilter` in `apps/api/src/common/filters/http-exception.filter.ts` to extract `code` and `details` safely from object responses and pass output through a small `redactSensitiveErrorText()` helper.
- [ ] **Step 4:** Re-run `pnpm --filter @bedrock-forge/api test -- http-exception.filter` and confirm green.

---

### Task 2: Validate `composer.json` Early in Compare & Updates Sync PHP/Service Layer

**Files:**
- Modify: `apps/worker/scripts/updates-compare.php:25-60`
- Modify: `apps/worker/scripts/composer-updates-sync.php:45-165`
- Modify: `apps/api/src/modules/sync/sync-updates.service.ts` (surface `COMPOSER_INVALID_JSON` / `COMPOSER_SCHEMA_INVALID` as `BadRequestException({ message, code, details })`)
- Modify: `packages/shared/src/types.ts` (add optional `validationIssues` / `composerValid` to `UpdatesCompareResponseSchema` if Compare reports non-fatal warnings)
- Test: `apps/worker/src/scripts/updates-sync-scripts.spec.ts`
- Test: `apps/api/src/modules/sync/sync-updates.service.spec.ts`

**Interfaces:**
- Produces in `updates-compare.php` output JSON:
  `validation: { composer_json_found: boolean; json_valid: boolean; json_error: string | null; composer_valid: boolean | null; errors: string[]; warnings: string[] }`
- Produces in `composer-updates-sync.php` stderr/exit 1 when pre-validation fails:
  Structured JSON line `{ success: false, code: "COMPOSER_INVALID_JSON" | "COMPOSER_VALIDATE_FAILED", error: string, details: {...} }` before any file write or `composer update`.

- [ ] **Step 1 (TDD Red):** Add tests in `apps/worker/src/scripts/updates-sync-scripts.spec.ts` and `apps/api/src/modules/sync/sync-updates.service.spec.ts`:
  - Broken JSON in `composer.json` (`{"require": {`) causes `updates-compare.php` to report `json_valid: false` + `json_error: "Syntax error"` rather than silently appearing as non-Bedrock, and `SyncUpdatesService.compareEnvironments` throws `BadRequestException` with `code: "COMPOSER_INVALID_JSON"` and `details: { environment: "source" | "target", file: "composer.json", jsonError }`.
  - Valid JSON with invalid Composer schema (e.g. `"require": "broken-string"` or missing `"name"` / invalid constraint caught by `composer validate --no-check-publish`) fails fast in `composer-updates-sync.php` before modifying `composer.json` or running `composer update`.
  - Valid `composer.json` with out-of-sync `composer.lock` completes `compare` cleanly with a clear `warnings[]` entry and does NOT throw `500`.
- [ ] **Step 2:** Run `pnpm --filter @bedrock-forge/worker test -- updates-sync-scripts` and `pnpm --filter @bedrock-forge/api test -- sync-updates` to verify TDD Red.
- [ ] **Step 3:** Implement helper `validateComposerManifest()` in both `updates-compare.php` and `composer-updates-sync.php`:
  - Use `json_decode($raw, true)` + `json_last_error() !== JSON_ERROR_NONE` check with `json_last_error_msg()`.
  - Check structural expectations (`is_array($decoded)`, optional `require` must be array/object if set).
  - Run `composer validate --no-check-publish --no-interaction --no-ansi --working-dir=...` (with configurable short timeout) and classify fatal errors (`exit >= 2` when fatal errors present) vs advisory warnings.
  - Update `apps/api/src/modules/sync/sync-updates.service.ts` to inspect `probe.validation` and throw typed `BadRequestException({ message, code, details })` when `json_valid === false` or fatal schema validation fails.
  - Update `apps/worker/src/processors/sync/services/sync-updates.service.ts` to validate Source/Target `composer.json` before `snapshot` / `apply-selective` / `apply-lockfile` mutations and parse structured PHP failure JSON into readable step logs & error messages.
- [ ] **Step 4:** Run worker & API tests (`updates-sync-scripts`, `sync-updates`) and confirm green.

---

### Task 3: Upgrade `error-explanation.tsx` & Build Reusable `<ErrorCallout />`

**Files:**
- Modify: `apps/web/src/lib/error-explanation.tsx`
- Create: `apps/web/src/components/ui/error-callout.tsx`
- Create: `apps/web/src/lib/error-explanation.spec.tsx`

**Interfaces:**
- `parseErrorExplanation(error: unknown, fallbackTitle?: string): ParsedErrorExplanation` (add optional `code?: string`, `technicalDetail?: string`, `severity?: "error" | "warning"`)
- `<ErrorCallout error={unknown} title?: string onDismiss?: () => void />` (renders summary, "Why this happened", "How to fix", HTTP/code badge, copy-to-clipboard button, and collapsible `<pre>` technical log block).

- [ ] **Step 1 (TDD Red):** Create `apps/web/src/lib/error-explanation.spec.tsx` verifying `parseErrorExplanation` maps:
  - `ApiError` with `code: "COMPOSER_INVALID_JSON"` -> clear explanation naming invalid `composer.json`, exact JSON parse reason, and suggested fix (`Files & Config` or local repo fix).
  - `ApiError` with `code: "COMPOSER_VALIDATE_FAILED"` -> Composer schema explanation + validation lines in `technicalDetail`.
  - Composer dependency conflict / auth failure (`Your requirements could not be resolved` / `401 Unauthorized` / `Could not authenticate against github.com`) -> actionable suggestion (`Check auth.json / deploy key on server`).
  - Automatic rollback message (`automatically rolled back Target`) -> clear reassuring headline explaining that Target was restored after post-update failure (`Loopback HTTP 500` / `Autoloader`).
  - SSH connection / exec failures (`Not connected`, `Unable to exec`, `Permission denied (publickey)`).
- [ ] **Step 2:** Run `pnpm --filter @bedrock-forge/web test -- error-explanation` to observe TDD Red.
- [ ] **Step 3:** Extend `apps/web/src/lib/error-explanation.tsx` (reusing existing `ApiError` parsing) and create `apps/web/src/components/ui/error-callout.tsx` matching Tailwind/shadcn design tokens in `apps/web/src/components/ui/`.
- [ ] **Step 4:** Re-run `pnpm --filter @bedrock-forge/web test -- error-explanation` and verify green.

---

### Task 4: Wire Inline Error Callouts & Smarter Job Failure UI into Sync Flows

**Files:**
- Modify: `apps/web/src/pages/project-detail/sync/hooks.ts:35-61`
- Modify: `apps/web/src/pages/project-detail/sync/components/UpdatesSyncPanel.tsx`
- Modify: `apps/web/src/pages/project-detail/sync/components/JobProgressPanel.tsx`
- Modify: `apps/web/src/pages/project-detail/sync/components/SyncHistoryRow.tsx`
- Modify: `apps/web/src/pages/project-detail/sync/components/UpdatesSyncPanel.spec.tsx`

**Interfaces:**
- Consumes: `showEnhancedErrorToast`, `parseErrorExplanation` from `@/lib/error-explanation`, `<ErrorCallout />` from `@/components/ui/error-callout`.

- [ ] **Step 1 (TDD Red):** Add tests in `UpdatesSyncPanel.spec.tsx` proving:
  - When `compareUpdates` rejects with `ApiError({ message: "Target composer.json is invalid JSON", code: "COMPOSER_INVALID_JSON", details: { environment: "target", jsonError: "Syntax error" } })`, `UpdatesSyncPanel` renders an inline `<ErrorCallout />` right above the table area (so the user doesn't miss an auto-dismissing toast) and calls `showEnhancedErrorToast`.
  - When `jobDone` has `status: "failed"` with rollback info, `JobProgressPanel` shows an explicit `Failed (Rolled Back)` badge + parsed `Why` / `How to fix` + toggleable execution log/details.
- [ ] **Step 2:** Run `pnpm --filter @bedrock-forge/web test -- UpdatesSyncPanel` to verify failure before edits.
- [ ] **Step 3:**
  - Replace plain `toast(...)` in `apps/web/src/pages/project-detail/sync/hooks.ts` (`useSyncPreflightMutation`, `useCompareUpdatesMutation`, `useCancelSyncMutation`) and `UpdatesSyncPanel.tsx` (`pushUpdatesMutation.onError`, `job:failed`) with `showEnhancedErrorToast(...)`.
  - Render `<ErrorCallout error={compareMutation.error} />` inline in `UpdatesSyncPanel.tsx` when `compareMutation.isError` is true.
  - Upgrade `JobProgressPanel.tsx` failure block (`jobDone.status === "failed"`) to render `<ErrorCallout error={jobDone.message} />` with an explicit `"Rolled back"` indicator when rollback occurred.
  - Upgrade `SyncHistoryRow.tsx` failed-row details & expandable tooltip/callout to pass `row.last_error` through `parseErrorExplanation`.
- [ ] **Step 4:** Run full verification across workspaces:
  - `pnpm --filter @bedrock-forge/shared build`
  - `pnpm --filter @bedrock-forge/api lint && pnpm --filter @bedrock-forge/api test && pnpm --filter @bedrock-forge/api build`
  - `pnpm --filter @bedrock-forge/worker lint && pnpm --filter @bedrock-forge/worker test && pnpm --filter @bedrock-forge/worker build`
  - `pnpm --filter @bedrock-forge/web lint && pnpm --filter @bedrock-forge/web test && pnpm --filter @bedrock-forge/web build`
