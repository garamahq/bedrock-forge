# Comprehensive Hardening, Internal Projects UI Polish & Staging Deploy Plan

> **For agentic workers:** Execute the plan task by task using the host tools. Steps use checkbox (`- [ ]`) syntax for tracking. Delegate only when requested by the user or required by applicable host instructions.

**Goal:** Ensure server-grade reliability across Sync/Updates/Git workers (fixing env-lock leaks, infinite retries, and Ubuntu/non-CyberPanel permission issues), add clear Preflight Warnings + `Latest Release` Git deployments, elevate internal `Projects` detail pages & tabs to strict `DESIGN_RULES.md` standards, and deploy cleanly to Staging (`https://forge.staging.ly`).

**Architecture:** Fix `SyncProcessor` Redis lock lifecycle and BullMQ `UnrecoverableError` semantics at the worker boundary; clean BullMQ/Redis state on environment deletion; extend `PreflightService` (`sync:updates`) and `PreflightReportCard` warning highlights; add additive Prisma field `git_deploy_source` (`"branch" | "latest_release"`) + webhook & worker tag resolution; normalize internal `project-detail/*` UI tabs with semantic design tokens, uncluttered single-env QuickBar visibility, streamlined tab navigation, and `showEnhancedErrorToast`; finally pass full monorepo verification, commit cleanly, and ship via `./deploy.sh`.

**Tech Stack:** TypeScript strict (`AGENTS.md`), Prisma + PostgreSQL, NestJS + BullMQ/Redis, React 19 + TanStack Query + Tailwind v4 CSS tokens (`DESIGN_RULES.md`), Docker Compose + `deploy.sh`.

**Spec / Reference:**
- `docs/reference/DESIGN_RULES.md`
- `docs/superpowers/plans/2026-12-07-hybrid-health-rollback.md`
- `docs/superpowers/plans/2026-12-07-composer-validation-and-error-ux.md`

## Global Constraints

- Follow `AGENTS.md`: strict TypeScript (no `any` or `as any`), explicit return types on API & Worker service/repository methods, Controller → Service → Repository boundaries strictly preserved.
- Follow `docs/reference/DESIGN_RULES.md`: NO raw color palette classes (`bg-emerald-*`, `bg-green-*`, `bg-amber-*`, `text-red-*`, `bg-blue-*`, etc.) in any edited component; use semantic tokens (`primary`, `success`, `warning`, `destructive`, `info`, `muted`) and `<StatusBadge />`.
- Never put credentials, tokens, or private keys in logs, exceptions, or migrations.
- All remote paths, git refs, tags, and commit SHAs must be validated with strict allowlist regexes and wrapped with `shellQuote()`.
- Always apply database schema migrations cleanly (`prisma migrate dev` + `prisma generate`) with additive defaults so `./deploy.sh` and `entrypoint.sh` upgrade existing Staging PostgreSQL data without data loss.

## Review Focus

1. **Redis Env-Lock Leak & Infinite Defer Loop:** `SyncProcessor.process` must acquire `envLock` inside `try { ... } finally { await envLock?.release(); }` (never leaving `StepTracker.start` or any DB call before `try`), and post-rollback or deleted-record failures must throw `UnrecoverableError` so BullMQ never retries them endlessly.
2. **Non-CyberPanel / Ubuntu Production Servers:** `fixCyberPanelOwnership` inside `SyncUpdatesService` must never abort an otherwise healthy update or auto-rollback just because the target uses Apache (`www-data`), non-root user, or lacks `lsphp`/`nobody` group.
3. **Preflight Warning Blindness:** `PreflightReportCard` must visually highlight `warn` and `block` checks (row tint + explicit `Warning` / `Blocked` badge + summary list) instead of letting yellow warnings blend into 10 uniform rows.
4. **Git Tag / Release Safety:** Supporting `release` webhooks (`action === "published"`) and `refs/tags/*` pushes must reject branch-only confusion, ignore deleted tags (`0000...` SHA), and validate tag names strictly (`/^[A-Za-z0-9._/@-]+$/` without `..` or leading `-`).
5. **QuickBar Context Confusion Inside Project Tabs:** `EnvironmentQuickBar` controls the active `?env=` context and must only show on single-environment tabs (`deploy`, `backups`, `plugins`, `themes`, `wp-core`, `tools`, `files-config`, `security`, `drift`) — hidden on project-wide/multi-env tabs (`environments`, `sync`, `activity`) where showing one selected environment above Source/Target selectors misleads operators.

---

### Task 1: Fix Worker Env-Lock Leaks, Retries, Redis Env Cleanup & Safe Permissions

**Files:**
- Modify: `apps/worker/src/processors/sync/sync.processor.ts:73-140`
- Modify: `apps/worker/src/processors/sync/services/sync-updates.service.ts` (safe permission step helper + throw `UnrecoverableError` after clean auto-rollback)
- Modify: `apps/api/src/modules/environments/environments.service.ts:342-402` (clean stale `forge:env-lock:<id>` on environment removal)
- Create/Update Test: `apps/worker/src/processors/sync/sync.processor.spec.ts`, `apps/worker/src/processors/sync/services/sync-updates.service.spec.ts`

**Interfaces:**
- Produces: guaranteed `envLock.release()` on any failure in `SyncProcessor.process`; `UnrecoverableError` wrapped on terminal `sync:updates` rollbacks and missing Prisma records (`P2025`).

- [ ] **Step 1 (TDD Red):** Add unit tests in `sync.processor.spec.ts` verifying:
  - If `StepTracker.start` rejects after `acquireEnvLock`, `envLock.release()` is still awaited and called.
  - Missing Prisma record (`code: "P2025"`) throws `UnrecoverableError`.
  - Add test in `sync-updates.service.spec.ts` verifying non-fatal warning when `fixCyberPanelOwnership` fails on a non-CyberPanel host, and verifying post-rollback rejection carries non-retryable signal cleanly.
- [ ] **Step 2:** Run `pnpm --filter @bedrock-forge/worker test -- "sync\.processor|sync-updates"` to verify TDD Red.
- [ ] **Step 3:** Fix `SyncProcessor.process`, `SyncUpdatesService`, and `EnvironmentsService.remove`. Clear stale local `forge:env-lock:18` and delayed orphaned BullMQ entries in local Redis.
- [ ] **Step 4:** Re-run tests and confirm green.

---

### Task 2: Highlight Preflight Warnings & Support `sync:updates` Preflight Readiness

**Files:**
- Modify: `packages/shared/src/types.ts` (`PreflightOperationSchema` includes `"sync:updates"`)
- Modify: `apps/api/src/modules/sync/dto/sync.dto.ts` (`@IsIn([..., "sync:updates"])`)
- Modify: `apps/api/src/modules/sync/preflight.service.ts` (`operation === "sync:updates"` checks: lock/concurrency, archived/maintenance, Google Drive when Core/Lockfile, SSH + PHP/Composer availability + `composer.json` validity, disk, HTTP health)
- Modify: `apps/web/src/pages/project-detail/sync/components/PreflightReportCard.tsx`
- Modify: `apps/web/src/pages/project-detail/sync/components/UpdatesSyncPanel.tsx`
- Test: `apps/api/src/modules/sync/preflight.service.spec.ts`, `apps/web/src/pages/project-detail/sync/components/UpdatesSyncPanel.spec.tsx`

**Interfaces:**
- Consumes: `/api/sync/preflight` with `operation: "sync:updates"`.
- Produces: highlighted `PreflightReportCard` rows (`Warning`, `Blocked`, `Ready` pills + top warning summary).

- [ ] **Step 1 (TDD Red):** Add tests for `"sync:updates"` in `preflight.service.spec.ts` and warning highlight badges in `UpdatesSyncPanel.spec.tsx` (or `PreflightReportCard.spec.tsx`).
- [ ] **Step 2:** Run API & Web tests to observe failures.
- [ ] **Step 3:** Implement shared enum, backend `"sync:updates"` preflight checks, upgraded `PreflightReportCard.tsx`, and optional `Check Readiness` trigger inside `UpdatesSyncPanel.tsx`.
- [ ] **Step 4:** Run `shared build`, `api test -- preflight`, `web test -- UpdatesSyncPanel|PreflightReportCard`.

---

### Task 3: Add `Latest Release / Tag` Deployment Support in `Git & Deploy`

**Files:**
- Modify: `prisma/schema.prisma` + new migration (`git_deploy_source String @default("branch")`)
- Modify: `packages/shared/src/types.ts` (`GitDeployPayloadSchema`: optional `useLatestRelease`, `releaseTag`)
- Modify: `apps/api/src/modules/environments/dto/git-deploy.dto.ts` (`git_deploy_source`, `useLatestRelease`, `releaseTag`)
- Modify: `apps/api/src/modules/environments/environments.service.ts` (`deployGit`, `triggerDeployWebhook` handling `release` events & tag pushes when `git_deploy_source === "latest_release"`)
- Modify: `apps/worker/src/processors/create-bedrock/create-bedrock.processor.ts` (`PROJECT_GIT_DEPLOY` resolving/checking out release tags cleanly)
- Modify: `apps/web/src/pages/project-detail/GitDeployTab.tsx` (Deployment Mode UI toggle + manual `Deploy Latest Release` + GitHub Release webhook instructions)
- Test: `apps/api/src/modules/environments/environments.service.spec.ts`, `apps/worker/src/processors/create-bedrock/create-bedrock.processor.spec.ts`

**Interfaces:**
- Produces: safe tag validation (`/^[A-Za-z0-9._/@-]+$/`), `release` (`action === "published"`) webhook trigger, UI selector between Branch Tracking vs Latest Release.

- [ ] **Step 1 (TDD Red):** Add API and Worker unit tests for `git_deploy_source === "latest_release"`, GitHub `release` webhook (`published` triggers deploy with `releaseTag`; `prerelease`/`draft` or non-published skipped cleanly), and worker `git fetch --tags` / tag checkout.
- [ ] **Step 2:** Run tests to verify TDD Red.
- [ ] **Step 3:** Update Prisma schema + create migration + `pnpm db:generate`, implement API/Worker/UI changes.
- [ ] **Step 4:** Re-run API, Worker, Web tests + builds cleanly.

---

### Task 4: Polish Internal `Projects` UI, Tab Navigation & `DESIGN_RULES.md` Compliance

**Files:**
- Modify: `apps/web/src/pages/ProjectDetailPage.tsx` (streamlined tab bar with grouped/scrollable layout + visible active pill + conditional `EnvironmentQuickBar` hidden on project-wide tabs + `showEnhancedErrorToast`)
- Modify: `apps/web/src/pages/project-detail/EnvironmentQuickBar.tsx` (`showEnhancedErrorToast`)
- Modify: `apps/web/src/pages/project-detail/WpCoreTab.tsx`, `ThemesTab.tsx`, `ProjectHistoryTab.tsx`, `RemoteOpsTab.tsx` (eliminate raw `amber-*`/`green-*`/`emerald-*`/`red-*` palette classes -> semantic `warning`/`success`/`destructive` tokens + `showEnhancedErrorToast`)
- Modify: `apps/web/src/pages/project-detail/environments/components/EnvironmentCard.tsx`, `AddEnvironmentWizard.tsx`, `WpUsersSection.tsx`, `ProtectedTablesPicker.tsx`, `apps/web/src/pages/project-detail/environments/hooks.ts`
- Modify: `apps/web/src/pages/project-detail/tools/components/*` (`DbSnapshotCard.tsx`, `DbSearchReplaceCard.tsx`, `WpCliConsoleCard.tsx`, `QuickFixActionsCard.tsx`, `WpDebugCard.tsx`)

**Interfaces:**
- Conforms strictly to `docs/reference/DESIGN_RULES.md` (zero raw Tailwind color palettes in `project-detail`).

- [ ] **Step 1:** Audit and refine `ProjectDetailPage.tsx` tab strip, overview layout spacing, conditional `EnvironmentQuickBar` visibility, and enhanced error toasts.
- [ ] **Step 2:** Normalize all raw color palette classes across `project-detail/*` files to semantic design tokens (`success`, `warning`, `destructive`, `info`, `<StatusBadge />`) and upgrade raw `toast(...)` errors to `showEnhancedErrorToast`.
- [ ] **Step 3:** Verify zero raw Tailwind color palette matches remain in `apps/web/src/pages/ProjectDetailPage.tsx` and `apps/web/src/pages/project-detail/` via `grep`.
- [ ] **Step 4:** Add/update component tests and run `pnpm --filter @bedrock-forge/web lint && pnpm --filter @bedrock-forge/web test && pnpm --filter @bedrock-forge/web build`.

---

### Task 5: Full Workspace Verification, Clean Git Commits & Deploy to Staging

**Files:**
- Run verification across `@bedrock-forge/shared`, `@bedrock-forge/api`, `@bedrock-forge/worker`, `@bedrock-forge/web`
- Deploy via `./deploy.sh` to Staging (`https://forge.staging.ly`)

- [ ] **Step 1:** Run full lint, test, and build across all packages (`shared`, `api`, `worker`, `web`).
- [ ] **Step 2:** Commit changes cleanly with Conventional Commits (`git status` clean before `./deploy.sh` so Staging gets a clean commit tag, not `-dirty`).
- [ ] **Step 3:** Run `./deploy.sh -y` targeting `.env.deploy` (`https://forge.staging.ly`, `INSTALL_CHROMIUM=false`), confirm image upload, DB snapshot + migration, container health check pass, and verify Staging UI & API `/health`!
