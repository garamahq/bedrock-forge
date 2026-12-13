# Local Issues Remediation, Preflight/Release Enhancements & Staging Deploy Plan

> **For agentic workers:** Execute the plan task by task using the host tools. Steps use checkbox (`- [ ]`) syntax for tracking. Delegate only when requested by the user or required by applicable host instructions.

**Goal:** Fix the root causes discovered in local Docker/Redis/env-lock execution, clarify Preflight Warning highlights in the UI, add Git `latest_release` / tag deployment support, and ship the verified build cleanly to Staging (`https://forge.staging.ly`).

**Architecture:** Harden BullMQ `SyncProcessor` lock lifecycle + non-retryable failure handling (`UnrecoverableError`) and clean Redis keys on environment deletion; highlight individual `warn` rows in `PreflightReportCard`; extend `Environment` git deployment settings + webhook handler to accept GitHub `release` / tag events and resolve latest release tags; rebuild local containers cleanly, commit in logical Conventional Commits, and deploy to Staging via `./deploy.sh`.

**Tech Stack:** TypeScript strict (`AGENTS.md`), NestJS, BullMQ / IORedis, Prisma, React + Tailwind, Bash (`deploy.sh`), Docker Compose.

**Related Files:**
- `apps/worker/src/processors/sync/sync.processor.ts`
- `apps/worker/src/utils/env-lock.ts`
- `apps/worker/src/processors/sync/services/sync-updates.service.ts`
- `packages/shared/src/queues.ts`
- `apps/api/src/modules/environments/environments.service.ts`
- `apps/api/src/modules/environments/environments.repository.ts`
- `apps/worker/src/processors/create-bedrock/create-bedrock.processor.ts`
- `apps/web/src/pages/project-detail/sync/components/PreflightReportCard.tsx`
- `apps/web/src/pages/project-detail/sync/components/UpdatesSyncPanel.tsx`
- `apps/web/src/pages/project-detail/GitDeployTab.tsx`
- `prisma/schema.prisma`
- `deploy.sh`

## Global Constraints

- Follow `AGENTS.md`: strict TypeScript (no `any`), explicit return types, no secrets in responses/logs, valid `shellQuote` on all remote git/SSH commands.
- Local DB/container fixes must NOT hardcode QA passwords or leave temporary test records in Postgres/Redis.
- Production/Staging deploy must pass full `lint` + `test` + `build` across `@bedrock-forge/shared`, `@bedrock-forge/api`, `@bedrock-forge/worker`, `@bedrock-forge/web`, and commit changes cleanly before running `./deploy.sh` (avoid `-dirty` tags on shared staging).

## Review Focus

1. **Per-Env Lock Leak in `SyncProcessor`:** Acquiring `envLock` before `try { ... } finally { envLock.release(); }` causes `StepTracker.start` failures (e.g., deleted job or DB error) to leak the Redis lock renewal interval indefinitely. Always put `acquireEnvLock` inside `try/finally` AND cancel/clean delayed BullMQ jobs + `forge:env-lock:<id>` when deleting an environment or project.
2. **Infinite Retry Loop on Rolled-Back Updates or Deleted Environments:** Retrying `sync:updates` automatically after a post-update `Auto Rollback` (`attempts: 3`) or missing Prisma record (`P2025`) repeats broken upgrades instead of stopping cleanly. Throw `UnrecoverableError` after clean auto-rollback or `P2025` missing record.
3. **Warning Visibility in `PreflightReportCard`:** Users see `Warnings` at the card top without immediately spotting which rows caused the warning (`php/wp` mismatch, `dirty git tree`, `production target`, etc.). Highlight `warn`/`block` rows distinctly with explicit `Warning` / `Blocked` badges and a summary count.
4. **Git Tag / Release Checkout Safety:** Rejecting branch deletion webhooks and sanitizing tag names (`refs/tags/<tag>`) prevents shell injection when deploying latest GitHub Releases via webhook or manual trigger.
5. **Non-CyberPanel Targets in `SyncUpdatesService`:** Running CyberPanel `fixCyberPanelOwnership` on Apache/DDEV/local targets (`www-data` or non-root user) can fail or break permissions unless skipped/scoped safely when `owner` or root access is absent.

---

### Task 1: Fix Local Container Sync + Env-Lock Leak & Cleanup

**Files:**
- Modify: `apps/worker/src/processors/sync/sync.processor.ts:73-139`
- Modify: `apps/worker/src/processors/sync/services/sync-updates.service.ts` (avoid failing non-root/non-CyberPanel targets on ownership fix + throw `UnrecoverableError` after clean auto-rollback)
- Modify: `apps/api/src/modules/environments/environments.service.ts` (purge Redis env-lock & remove queued/delayed jobs on environment deletion)
- Test: `apps/worker/src/processors/sync/sync.processor.spec.ts`

- [ ] **Step 1 (TDD Red):** Add unit test in `sync.processor.spec.ts` proving `envLock.release()` runs even if `StepTracker.start()` rejects, AND rolled-back `sync:updates` wraps failure in BullMQ `UnrecoverableError` (or checks missing record `P2025`).
- [ ] **Step 2:** Move `acquireEnvLock` + `try { const tracker = await StepTracker.start(...); ... } finally { await envLock?.release(); }` so no exception before `StepTracker.start` leaks `forge:env-lock:<id>`.
- [ ] **Step 3:** Flush orphaned local BullMQ delayed jobs (`eb80661e`, `c6ef40b4`), delete stale `forge:env-lock:18`, verify/align local `Misaha` DB environment paths (`staging` / `production`) in `sim-target`, and rebuild local `forge` & `web` containers (`INSTALL_CHROMIUM=false`) so the latest `composer.json` pre-validation & Error UX code runs locally.
- [ ] **Step 4:** Run worker & API tests + verify local browser workflow on `http://127.0.0.1:3002`.

---

### Task 2: Clarify Preflight Warnings UX & Add Preflight for `Updates (Composer)`

**Files:**
- Modify: `apps/web/src/pages/project-detail/sync/components/PreflightReportCard.tsx`
- Modify: `apps/api/src/modules/sync/dto/sync.dto.ts` (add `"sync:updates"` to `PreflightCheckDto.operation`)
- Modify: `apps/api/src/modules/sync/preflight.service.ts` (support `"sync:updates"` checks: lock/concurrency, Composer binary, `composer.json` validity, disk, SSH)
- Modify: `apps/web/src/pages/project-detail/sync/components/UpdatesSyncPanel.tsx` (optional readiness card before Promote)
- Test: `apps/web/src/pages/project-detail/sync/components/PreflightReportCard.spec.tsx`, `apps/api/src/modules/sync/preflight.service.spec.ts`

- [ ] **Step 1 (TDD Red):** Add component test verifying `PreflightReportCard` puts explicit `"Warning"` / `"Blocked"` row badges, warning border/tint on non-passing rows, and a top summary listing warning check titles (`e.g. "3 warnings: PHP & WordPress compatibility, Target Git working tree, Impact & protections"`).
- [ ] **Step 2:** Update `PreflightReportCard.tsx` to group or highlight `block` & `warn` items clearly and show per-row status badge (`Warning` / `Blocked` / `Ready`).
- [ ] **Step 3:** Add `"sync:updates"` support in `PreflightService` + `UpdatesSyncPanel.tsx` and run Web + API tests.

---

### Task 3: Add "Latest Release / Tag" Deployment Support in `Git & Deploy`

**Files:**
- Modify: `prisma/schema.prisma` + migration (add `git_deploy_mode` enum/field `"branch" | "latest_release"` on `Environment`, or tag metadata `git_release_tag`)
- Modify: `apps/api/src/modules/environments/dto/git-deploy.dto.ts` & `environments.service.ts` (`triggerDeployWebhook` accepts `githubEvent === "release"` when `action === "published"` and tag pushes `refs/tags/*` when env mode is `"latest_release"`, plus manual `gitDeploy` can target `useLatestRelease: true`)
- Modify: `apps/worker/src/processors/create-bedrock/create-bedrock.processor.ts` (fetch tags & resolve latest SemVer/published tag via `git fetch --tags origin` / `git tag --sort=-v:refname` or GitHub API when `useLatestRelease: true`)
- Modify: `apps/web/src/pages/project-detail/GitDeployTab.tsx` (add deploy strategy switch: **Branch Push** vs **Latest GitHub Release / Tag** + clear webhook setup note for `Releases` event)
- Test: `apps/api/src/modules/environments/environments.service.spec.ts`, `apps/worker/src/processors/create-bedrock/create-bedrock.processor.spec.ts`

- [ ] **Step 1 (TDD Red):** Add API & Worker tests for `triggerDeployWebhook` accepting `x-github-event: release` (`action: "published"`) and `CreateBedrockProcessor` checking out the resolved release tag SHA cleanly with `shellQuote()`.
- [ ] **Step 2:** Implement schema + DTO + `triggerDeployWebhook` + worker `latest_release` tag resolution + UI toggle in `GitDeployTab.tsx`.
- [ ] **Step 3:** Run `pnpm db:generate`, API, Worker, and Web tests + builds.

---

### Task 4: Commit Cleanly & Deploy to Staging (`https://forge.staging.ly`)

**Files:**
- Verify `.env.deploy` (`DOMAIN=https://forge.staging.ly`, `INSTALL_CHROMIUM=false`)
- Execute `./deploy.sh`

- [ ] **Step 1:** Run full pre-commit quality gates:
  `pnpm --filter @bedrock-forge/shared build && pnpm --filter @bedrock-forge/api lint && pnpm --filter @bedrock-forge/api test && pnpm --filter @bedrock-forge/api build && pnpm --filter @bedrock-forge/worker lint && pnpm --filter @bedrock-forge/worker test && pnpm --filter @bedrock-forge/worker build && pnpm --filter @bedrock-forge/web lint && pnpm --filter @bedrock-forge/web test && pnpm --filter @bedrock-forge/web build`
- [ ] **Step 2:** Group and commit changes on branch cleanly using Conventional Commits (so `deploy.sh` tags a clean SHA without `-dirty`).
- [ ] **Step 3:** Run `./deploy.sh` targeting Staging (`https://forge.staging.ly`): builds `forge` + `web` images locally, runs remote pre-deploy PostgreSQL snapshot, uploads images over SSH, applies `prisma migrate deploy`, waits for `/health` green, and auto-cleans old images.
- [ ] **Step 4:** Verify `https://forge.staging.ly` HTTP health, login, `Updates (Composer)`, `Preflight`, and `Git & Deploy` tabs cleanly.
