# Bedrock Forge UI/UX & Operational Workflows Improvement Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Resolve all identified UI/UX defects (native browser confirm dialogs, icon-button accessibility gaps, hover-only controls, table overflow clipping, broken routing/notification deep links, Standard vs Bedrock WP-Admin URL bug) and streamline high-frequency operational workflows (inline Backups in Project Detail, actionable Sync preflight & GDrive setup shortcuts, per-plugin bulk feedback, structured Remote Ops sub-tabs, and incremental decomposition of oversized monolith pages).

**Architecture:** Strictly preserve the existing Bedrock Forge architecture (`React 19 + Vite + TanStack Query v5 + Tailwind CSS v4 + Radix UI / Lucide icons` on web; `Controller -> Service -> Repository` on NestJS API; BullMQ processors on worker). Reuse existing primitives (`AlertDialog`, `DangerConfirmDialog`, `ErrorState`, `DataTable`, `showEnhancedErrorToast` / `parseErrorExplanation`, `ExecutionLogPanel`) before adding anything new. Keep all server state in TanStack Query and colocated `api.ts` / `hooks.ts` / `types.ts` files per `AGENTS.md`.

**Tech Stack:** TypeScript (strict mode, zero `any`), React 19, React Router v7, TanStack Query v5, Radix UI, Lucide React, Tailwind CSS v4, Vitest + React Testing Library (`apps/web`), Jest (`apps/api`, `apps/worker`).

**Global Constraints:**
- Never introduce `any`, `as any`, or unguarded `@ts-ignore`.
- Never use native `window.confirm()`, `window.alert()`, or `window.prompt()` in application UI.
- Never fetch server data via `useEffect`; use TanStack Query hooks and invalidate affected query keys after mutations.
- Preserve existing RBAC route guards (`PrivateRoute`, `MaintainerRoute`, `ManagerRoute`, `AdminRoute`) and never expose encrypted secrets in responses or UI state.
- Use Lucide SVG icons consistently instead of Unicode emoji characters in UI chrome/toasts.

**Review Focus:** Verify after each phase that:
1. All modified components render cleanly on mobile (`375px`) and desktop (`1280px+`) without horizontal clipping outside intentional `overflow-x-auto` table containers.
2. Keyboard navigation (`Tab` / `Enter` / `Escape`) reaches every interactive button (`focus-within` / `aria-label`).
3. Tests (`pnpm --filter @bedrock-forge/web test`), type checks (`pnpm --filter @bedrock-forge/web lint`), and production builds (`pnpm --filter @bedrock-forge/web build`) pass cleanly.

---

## Execution Order & Phase Overview

- **Phase 1 — Safety, Contrast, Error Recovery & Shared Primitives:** Eliminate native `confirm()` dialogs (especially live-DB operations like `DbSearchReplaceCard`), fix horizontal table overflow clipping, standardize `<ErrorState />`, replace raw Unicode emojis with Lucide icons, and fix verified dark/light contrast failures + chart theme tokens.
- **Phase 2 — Accessibility, Touch Targets, Focus & Forms:** Add `aria-label` and comfortable touch/pointer sizing (`>= 32-38px`) to icon buttons, expose hover-only actions on focus-within and touch viewports, restore missing focus rings, migrate `h-screen` -> `h-dvh`, and bind form validation (`aria-invalid` / `aria-describedby` / `role="alert"`) + unsaved-changes guards.
- **Phase 3 — Operational Navigation, Notification Inbox & Context Routing Fixes:** Fix misrouted Attention items (`ProblemsPage` + `DashboardPage`), make the Notification Bell interactive with an all-roles `/inbox` view + worker `action_url` generation, detect Bedrock vs Standard WordPress in `EnvironmentQuickBar`, and add dynamic `document.title` + `DataTable` `aria-sort`.
- **Phase 4 — Daily Operational Workflow Simplification:** Make `BackupsTab` directly actionable inside Project Detail, add missing-GDrive quick-fix shortcuts in `PushPanel` + auto-refresh Sync History, surface per-plugin bulk failure details in `PluginsTab`, and upgrade mobile Project Detail navigation.
- **Phase 5 — Frontend Modularity & `AGENTS.md` Alignment:** Reorganize `RemoteOpsTab` into guarded sub-tabs with colocated hooks, incrementally split multi-thousand-line monoliths (`PluginsTab` 2,147L, `ProjectsPage` 1,612L, `SecurityTab` 1,334L, etc.) while pruning unnecessary `useEffect` state-sync hooks, and remove 13 pass-through re-export wrapper files.

---

## Phase 1: Safety, Error Recovery & Shared Primitive Consistency

### Task 1.1: Replace All Native `confirm()` Dialogs with Radix Confirmation Dialogs

**Why:** Native `window.confirm()` blocks main-thread rendering, cannot display structured warnings (e.g., exact target database or table exclusion hints), breaks dark-theme aesthetics, and cannot enforce accessible focus trapping. Especially critical in `DbSearchReplaceCard.tsx:93`, which executes live database mutations.

**Files to inspect & modify:**
- Reuse: `apps/web/src/components/ui/alert-dialog.tsx` and `apps/web/src/components/ui/danger-confirm-dialog.tsx`
- Modify:
  - `apps/web/src/pages/project-detail/tools/components/DbSearchReplaceCard.tsx` (`window.confirm` at line 93)
  - `apps/web/src/pages/ProjectsPage.tsx` (`confirm(` at line 1584)
  - `apps/web/src/pages/ProjectDetailPage.tsx` (`confirm(` at line 850)
  - `apps/web/src/pages/ServersPage.tsx` (`confirm(` at line 843)
  - `apps/web/src/pages/MonitorsPage.tsx` (`confirm(` at line 986)
  - `apps/web/src/pages/settings/custom-plugins/components/InventoryDialog.tsx` (`confirm(` at lines 89, 279)
  - `apps/web/src/pages/settings/integrations/components/PageSpeedIntegration.tsx` (`confirm(` at line 83)
- Test: `apps/web/src/pages/confirm-dialogs.spec.tsx` (or colocated tests next to key forms such as `DbSearchReplaceCard.spec.tsx` + updates to `MonitorsPage.spec.tsx` / `ProjectDetailPage.spec.tsx`)

- [x] **Step 1: Write failing tests for non-native confirmation flows**
Create `apps/web/src/pages/project-detail/tools/components/DbSearchReplaceCard.spec.tsx` verifying that clicking Submit opens an accessible `role="alertdialog"` displaying the search/replace values and target environment instead of calling `window.confirm` (spy on `window.confirm` and assert `not.toHaveBeenCalled()`, click confirm button in dialog to trigger API call). Also add a quick-link delete test in `apps/web/src/pages/ProjectDetailPage.spec.tsx` verifying the Radix `AlertDialog` opens on quick-link deletion.

- [x] **Step 2: Run test to verify failure**
Run: `pnpm --filter @bedrock-forge/web test -- DbSearchReplaceCard.spec.tsx ProjectDetailPage.spec.tsx`
Expected: FAIL (`window.confirm` is currently invoked and no `alertdialog` renders).

- [x] **Step 3: Create/verify shared confirmation usage & update all 8 call sites**
1. In `DbSearchReplaceCard.tsx`: store pending form payload in local component state (`pendingPayload`), render `<DangerConfirmDialog>` (or `<AlertDialog>`) summarizing `search` -> `replace`, environment type/domain, and dry-run/live warning, then trigger mutation only on confirm.
2. Replace `confirm(` in `ProjectDetailPage.tsx:850` (Quick Link deletion), `ServersPage.tsx:843` (server deletion — consider `DangerConfirmDialog` requiring typing server name or explicit destructive confirm), `MonitorsPage.tsx:986`, `ProjectsPage.tsx:1584`, `InventoryDialog.tsx:89,279`, and `PageSpeedIntegration.tsx:83` using controlled `<AlertDialog>` / `<DangerConfirmDialog>` state (`confirmTarget`).
3. Keep dialog open-state cleanup on mutation success/error and disable confirm button while `isPending`.

- [x] **Step 4: Verify zero native `confirm(` calls remain & tests pass**
Run:
```bash
! grep -rnE "window\.confirm|\bconfirm\(" apps/web/src/pages/
pnpm --filter @bedrock-forge/web test -- DbSearchReplaceCard.spec.tsx ProjectDetailPage.spec.tsx MonitorsPage.spec.tsx
```
Expected: grep returns zero matches; all targeted tests PASS.

---

### Task 1.2: Fix Horizontal Table Overflow Clipping & Standardize `<ErrorState />`

**Why:** While `DataTable.tsx:187` already wraps `<table>` in `<div className="overflow-x-auto">`, multiple hand-rolled tables wrap `<table>` directly inside `overflow-hidden` containers without an inner `overflow-x-auto` wrapper, clipping columns and row action buttons on tablets/narrow laptops. Additionally, `BackupsPage.tsx:565` renders a raw `<button>Retry</button>` instead of the shared `<ErrorState />` component from `@/components/crud/StateViews`.

**Verified affected tables to inspect & fix:**
- `apps/web/src/pages/project-detail/sync/SyncTab.tsx` (lines 103–104: `overflow-hidden` around `<table>`)
- `apps/web/src/pages/project-detail/plugins/PluginsTab.tsx` (lines 1231–1232, 1815–1816)
- `apps/web/src/pages/BackupsPage.tsx` (lines 565 raw `<button>Retry</button>`, lines 573–574 table wrapper)
- `apps/web/src/pages/NotificationsPage.tsx` (lines 693–694 table wrapper)
- `apps/web/src/pages/security/tabs/ScheduleTabs.tsx` (lines 34–35, 204–205)
- `apps/web/src/pages/project-detail/backups/components/BackupsList.tsx` (lines 52–53)
- Audit remaining `<table` occurrences found in `MonitorDetailPage.tsx:757`, `ActivityPage.tsx:595`, `ImportFromServerDialog.tsx:374`, `DriftTab.tsx:342,410`, `VersionCompareTable.tsx:298`, `GithubCatalogCard.tsx:129`, `InventoryDialog.tsx:181`, `WpCronJobsCard.tsx:62`, `PluginsTable.tsx:34`, `SecurityLogsTab.tsx:91`, `SessionsTab.tsx:77` to ensure each `<table` sits inside an explicit `overflow-x-auto` container.

- [x] **Step 1: Add regression tests for error state & responsive table wrappers**
Add tests in `apps/web/src/pages/BackupsPage.spec.tsx` verifying:
- Query error renders shared `ErrorState` ("Failed to load..." / `Try again` button from `StateViews.tsx`) rather than an unstyled raw button.
- The table container includes `overflow-x-auto`.

- [x] **Step 2: Run test to verify failure**
Run: `pnpm --filter @bedrock-forge/web test -- BackupsPage.spec.tsx`
Expected: FAIL on missing `ErrorState` text/test attributes or missing `overflow-x-auto` wrapper.

- [x] **Step 3: Apply `<div className="overflow-x-auto">` wrappers & `<ErrorState />`**
1. Update `BackupsPage.tsx:565` to render `<ErrorState title="Failed to load backups" description={...} onRetry={() => refetch()} />` from `@/components/crud/StateViews`.
2. Wrap each unguarded `<table>` container cleanly (`<div className="rounded-xl border border-border/60 overflow-hidden"><div className="overflow-x-auto"><table ...>` or migrate simple lists to `DataTable` where appropriate in Phase 5).

- [x] **Step 4: Run tests & build**
Run: `pnpm --filter @bedrock-forge/web test -- BackupsPage.spec.tsx && pnpm --filter @bedrock-forge/web lint`
Expected: PASS.

---

### Task 1.3: Replace Unicode Emoji UI Icons with Consistent Lucide SVG Icons

**Why:** Per `ui-ux-pro-max` icon standards and existing dark-first design tokens, Unicode emojis (`⚠️`, `⚡`, `🔌`, etc.) render inconsistently across OS/browser fonts in Linux/macOS/Windows environments and break visual uniformity inside buttons, alerts, and toast titles.

**Verified call sites:**
- `apps/web/src/pages/project-detail/EnvironmentQuickBar.tsx:94` (`title: "⚡ Cache Flushed"` -> clean text `"Cache Flushed"`, optionally Lucide icon in toast or banner)
- `apps/web/src/pages/settings/backup/components/ManualBackupConfig.tsx:47` (`⚠️ Google Drive is not configured...` -> `<AlertTriangle className="h-4 w-4 shrink-0 text-warning" />` in flex row)
- `apps/web/src/pages/project-detail/tools/components/WpCliConsoleCard.tsx:44-51` (`⚡`, `🔌` preset chips -> structured `{ label, command, desc, icon: LucideIcon }` with `Zap`, `Database`, `Plug`)
- Also sweep remaining `apps/web/src/` for any decorative emoji characters in `DbSnapshotCard.tsx`, `WpDebugCard.tsx`, `NotificationsPage.tsx` and swap with crisp Lucide SVGs.

- [x] **Step 1: Add/update unit assertion for icon rendering**
Verify in a focused component test (e.g. `WpCliConsoleCard.spec.tsx` or `EnvironmentQuickBar.spec.tsx`) that quick-action presets render crisp button labels without emoji glyphs and `Cache Flushed` toast text uses clean wording.

- [x] **Step 2: Implement Lucide icon replacements across all verified sites**
Update `WpCliConsoleCard.tsx`, `ManualBackupConfig.tsx`, `EnvironmentQuickBar.tsx`, and any remaining emoji hits found by a UTF-8 non-ASCII UI-icon check.

- [x] **Step 3: Verify via grep & tests**
Run `pnpm --filter @bedrock-forge/web test && pnpm --filter @bedrock-forge/web lint`.

---

### Task 1.4: Fix Translucent Surface Contrast Failures & Hardcoded Chart Colors

**Why:**
1. `ProjectDetailPage.tsx:712` (`text-warning-foreground bg-warning/10`) and `apps/web/src/lib/error-explanation.tsx:403` (`bg-warning/20 text-warning-foreground`) pair `--warning-foreground` (`210 40% 98%` near-white in light mode; `222 32% 7%` near-black in dark mode from `index.css:62,96`) with low-alpha translucent backgrounds — rendering unreadable low-contrast text in both themes.
2. `SecurityScoreGauge.tsx:18-24` hardcodes 5 raw Hex colors instead of semantic CSS variables and animates Recharts `<Pie>` unconditionally without respecting reduced-motion preferences.

**Files to modify:**
- `apps/web/src/pages/ProjectDetailPage.tsx` (line 712: `text-warning` instead of `text-warning-foreground`)
- `apps/web/src/lib/error-explanation.tsx` (line 403: `text-warning` instead of `text-warning-foreground`; verify `showEnhancedErrorToast` at lines 327–332)
- `apps/web/src/pages/security/components/SecurityScoreGauge.tsx` (replace Hex with CSS custom property colors / tokens and disable chart entrance animation when `prefers-reduced-motion: reduce` matches)

- [x] **Step 1: Write failing unit tests (`error-explanation.spec.tsx` & `SecurityScoreGauge.spec.tsx`)**
Assert `InlineErrorAlert` rolled-back badge uses `text-warning` (not `text-warning-foreground`) and `SecurityScoreGauge` passes `isAnimationActive={false}` under reduced-motion media query.

- [x] **Step 2: Run tests to verify failure**
Run: `pnpm --filter @bedrock-forge/web test -- error-explanation.spec.tsx SecurityScoreGauge.spec.tsx`

- [x] **Step 3: Apply contrast fixes & semantic chart tokens**

- [x] **Step 4: Run tests & lint**
Run: `pnpm --filter @bedrock-forge/web test -- error-explanation.spec.tsx SecurityScoreGauge.spec.tsx && pnpm --filter @bedrock-forge/web lint`.

---

## Phase 2: Accessibility, Keyboard & Touch Ergonomics

### Task 2.1: Add Descriptive `aria-label` Attributes to All Icon-Only Buttons

**Why:** Every `size="icon"` button without visible text or `aria-label` is announced only as `"button"` by screen readers and fails automated accessibility checks. Note: tooltip triggers do NOT automatically label buttons unless `aria-label` or `sr-only` text is present on the `<button>` itself.

**Verified audit targets (partial list from `grep -rn "size=\"icon\"" apps/web/src/pages/`):**
- `apps/web/src/pages/InvoicesPage.tsx:931`
- `apps/web/src/pages/DomainsPage.tsx:483`
- `apps/web/src/pages/NotificationsPage.tsx:660`
- `apps/web/src/pages/ServersPage.tsx:750`
- `apps/web/src/pages/UsersPage.tsx:396`
- `apps/web/src/pages/PackagesPage.tsx:463,603`
- `apps/web/src/pages/ClientsPage.tsx:380`
- `apps/web/src/pages/TagsPage.tsx:303,311`
- `apps/web/src/pages/ProjectDetailPage.tsx:694,776,831,846`
- `apps/web/src/pages/ServerDetailPage.tsx:1072,1096,1121,1129`
- `apps/web/src/pages/MonitorDetailPage.tsx:455`
- `apps/web/src/pages/ClientDetailPage.tsx:186`
- `apps/web/src/pages/project-detail/environments/components/EnvironmentCard.tsx:159,168`
- `apps/web/src/pages/project-detail/backups/components/BackupsList.tsx:120,134,146,176,196`
- `apps/web/src/pages/project-detail/sync/components/SyncHistoryRow.tsx:91`
- `apps/web/src/pages/project-detail/plugins/PluginsTab.tsx:989,1303`
- `apps/web/src/pages/project-detail/RemoteOpsTab.tsx:562,570,582,594,646`
- `apps/web/src/pages/settings/**/*` (`BackupHistoryList.tsx`, `PluginsTable.tsx`, `ConfigurationCatalog.tsx`, `GdriveStorage.tsx`, `TwoFactorAuthForm.tsx`, `ActiveSessionsPanel.tsx`)

- [x] **Step 1: Inspect & list exact unlabeled `size="icon"` buttons cleanly**
Run a targeted script/command during implementation to enumerate every `size="icon"` `<Button>` missing both `aria-label` and `<span className="sr-only">` inside `apps/web/src/`.

- [x] **Step 2: Write accessibility test for representative operational views**
Add assertions in `apps/web/src/pages/operational-pages.test.tsx` (or new `aria-labels.spec.tsx`) ensuring all rendered `button` roles have a non-empty accessible name (`expect(btn).toHaveAccessibleName()`).

- [x] **Step 3: Add context-rich `aria-label` & comfortable target sizing to every icon-only button**
Examples: `aria-label={\`Edit \${link.label}\`}`, `aria-label={\`Delete \${link.label}\`}`, `aria-label={\`Actions for \${server.name}\`}`, `aria-label="Copy token"`, `aria-label="Refresh files"`.
Upgrade cramped `h-7 w-7` (`28×28px`) action buttons (`DashboardPage.tsx:510`, `InvoicesPage.tsx:931`, `DomainsPage.tsx:483`, `NotificationsPage.tsx:660`, `ServersPage.tsx:750`, `UsersPage.tsx:396`, `TagsPage.tsx:304,312`, `FailedJobsAssistant.tsx:211`) to at least `h-8 w-8` in dense tables (`h-9 w-9` on cards/mobile) with `gap-1.5`/`gap-2` spacing and `touch-action: manipulation`.

- [x] **Step 4: Run test suite & accessibility assertion**
Run: `pnpm --filter @bedrock-forge/web test && pnpm --filter @bedrock-forge/web lint`.

---

### Task 2.2: Fix Hover-Only Interactive Controls for Keyboard & Touch Devices

**Why:** Controls styled with `opacity-0 group-hover:opacity-100` (without `focus-within` or mobile visibility) are completely invisible to touch users and invisible while tabbing via keyboard.

**Verified call sites:**
- `apps/web/src/pages/ProjectDetailPage.tsx:828`: Quick Links Edit/Delete container uses `opacity-0 group-hover:opacity-100 transition-opacity`.
- `apps/web/src/pages/ProjectsPage.tsx:547`: Card selection checkbox / hover actions using hover-only opacity.

- [x] **Step 1: Sweep for any other `opacity-0 group-hover:opacity-100` occurrences in `apps/web/src/`**
Run `grep -rn "opacity-0 group-hover:opacity-100" apps/web/src/`.

- [x] **Step 2: Write failing test / class check or focus behavior test**
Assert in `ProjectDetailPage.spec.tsx` that Quick Link action controls remain reachable/visible on focus (`group-focus-within:opacity-100` / visible on mobile `< sm` via `opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100`).

- [x] **Step 3: Update classes consistently across all sites**
Use `opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 focus-visible:opacity-100 transition-opacity` (or always-visible when an item is selected, as in multi-select project cards!).

- [x] **Step 4: Run tests**
Run: `pnpm --filter @bedrock-forge/web test -- ProjectDetailPage.spec.tsx`.

---

### Task 2.3: Focus Ring Discipline, Non-Color Status Signals & Mobile `dvh` Viewport

**Why (`ui-ux-pro-max` CRITICAL/HIGH checks):**
- `ProtectedTablesPicker.tsx:84` applies `focus:outline-none` without `focus-visible:ring-*`, hiding keyboard focus.
- `Header.tsx:53-96` (`WsStatusDot`) relies solely on an `8px` colored dot (`color-not-only`) with no visible status badge/text on disconnect/reconnect.
- `AppLayout.tsx:22`, `LoginPage.tsx:89`, and `NotFoundPage.tsx:6` use `h-screen`/`min-h-screen` instead of `h-dvh`/`min-h-dvh`, and `<main>` lacks `scroll-padding-top` to keep focused targets clear of the sticky header (`focus-not-obscured`).
- `button.tsx:7` (and ~50 occurrences) use `transition-all` rather than explicit property transitions, and ~238 micro-text elements use `< 12px` (`text-[9px]`–`text-[11px]`).

**Files to modify:**
- `apps/web/src/pages/project-detail/environments/components/ProtectedTablesPicker.tsx` (line 84: replace `focus:outline-none` with `focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1`)
- `apps/web/src/components/layout/Header.tsx` (`WsStatusDot` lines 53–96: render an explicit compact warning/disconnected pill with icon + text when `status !== "connected"`)
- `apps/web/src/components/layout/AppLayout.tsx`, `apps/web/src/pages/LoginPage.tsx`, `apps/web/src/pages/NotFoundPage.tsx`, `apps/web/src/index.css` (`h-dvh`/`min-h-dvh`, `touch-action: manipulation`, `scroll-padding-top`)
- `apps/web/src/components/ui/button.tsx` (line 7: replace `transition-all` with `transition-[color,background-color,border-color,box-shadow,transform,opacity]`) + targeted legibility lift of unreadable `text-[9px]`/`text-[10px]` labels to `text-xs` (`12px`) where space permits

- [x] **Step 1: Write failing tests**
Update `Header.shell.spec.tsx` asserting disconnected/reconnecting WebSocket state renders readable text status (not only a colored dot) and test `ProtectedTablesPicker` badge remove button retains focus ring classes.

- [x] **Step 2: Implement & verify**
Run: `pnpm --filter @bedrock-forge/web test -- Header.shell.spec.tsx && pnpm --filter @bedrock-forge/web lint`.

---

### Task 2.4: Accessible Form Error Binding (`ARIA`) & Unsaved Changes Protection

**Why (`ui-ux-pro-max` Forms & Feedback):**
- `LoginPage.tsx:176-227` (and modal forms across pages) omit `aria-invalid`, `aria-describedby`, and `role="alert"` on validation/submit errors.
- Long/free-text editors outside `RemoteOpsTab` — specifically `Project Notes` (`ProjectDetailPage.tsx:704-746`) and multi-field dialogs (`InventoryDialog`, `CreateProjectDialog`) — discard unsaved edits silently on cancel/backdrop dismiss.

**Files to modify:**
- `apps/web/src/pages/LoginPage.tsx` (bind `aria-invalid`, `aria-describedby`, and `role="alert"` on server error banner)
- `apps/web/src/pages/ProjectDetailPage.tsx` (confirm before discarding dirty `notesText` on Cancel)
- Shared dialog forms edited in Phase 1/5 (prevent silent outside-click close while form state `isDirty`)

- [x] **Step 1: Write failing test for `LoginPage` validation ARIA attributes & dirty `Project Notes` cancel guard**
- [x] **Step 2: Implement bindings & guard, then run `pnpm --filter @bedrock-forge/web test -- LoginPage ProjectDetailPage.spec.tsx`**.

---

## Phase 3: Operational Navigation, Notification Inbox & Context Routing Bugs

### Task 3.1: Unify `attentionHref()` Across `ProblemsPage` & `DashboardPage`

**Why:**
1. `apps/web/src/pages/ProblemsPage.tsx:83-101` checks `plugin_scan_stale` and `no_security_schedule`, then falls back to `tab=backups` even for `monitor_down` and `no_monitor` (which live under `/monitors`, not project backups!).
2. `apps/web/src/pages/DashboardPage.tsx:513-518` ignores `item.type` and `item.environmentId` completely, only linking to `/projects/${item.projectId}` or `/problems`.

**Files:**
- Create: `apps/web/src/lib/attention-href.ts` + `apps/web/src/lib/attention-href.spec.ts`
- Modify:
  - `apps/web/src/pages/ProblemsPage.tsx` (replace local `attentionHref` at lines 83–101)
  - `apps/web/src/pages/DashboardPage.tsx` (replace inline link at lines 513–518; verify shared `AttentionItem` type fields align)

- [x] **Step 1: Write failing unit tests in `apps/web/src/lib/attention-href.spec.ts`**
Test every attention item type:
- `domain_expiring` with `actionPayload.domainName` -> `/domains?search=...`
- `monitor_down` -> `/monitors` (or `/monitors/${monitorId}` when `actionPayload.monitorId` exists; check actual backend payload shape first)
- `no_monitor` -> `/monitors` (or `/projects/${projectId}?tab=overview&env=${environmentId}` if project-scoped; verify monitor creation flow so user lands cleanly where they can add the monitor!)
- `plugin_scan_stale` -> `/projects/${projectId}?tab=plugins&env=${environmentId}`
- `no_security_schedule` -> `/projects/${projectId}?tab=security&env=${environmentId}`
- `backup_overdue` / `no_backup_schedule` / `backup_failed` -> `/projects/${projectId}?tab=backups&env=${environmentId}`
- Fallback when `projectId` present without `environmentId` -> `/projects/${projectId}`
- Generic fallback -> `/problems` or `/dashboard`

- [x] **Step 2: Run test to verify failure**
Run: `pnpm --filter @bedrock-forge/web test -- attention-href.spec.ts`

- [x] **Step 3: Inspect `AttentionItem` payload shapes in API `dashboard` / `problems` service, implement `apps/web/src/lib/attention-href.ts`, and wire both `ProblemsPage.tsx` & `DashboardPage.tsx`**
Verify backend `actionPayload` keys (`domainName`, `monitorId`, etc.) before finalizing `attention-href.ts`.

- [x] **Step 4: Run tests**
Run: `pnpm --filter @bedrock-forge/web test -- attention-href.spec.ts DashboardPage.spec.tsx operational-pages.test.tsx`.

---

### Task 3.2: Make Notification Bell Interactive, Add `/inbox` Route & Populate `action_url`

**Why:**
1. In `apps/web/src/components/layout/Header.tsx:285-320`, notification dropdown items have `cursor-default` and zero `onClick` handler — users cannot click an alert to mark it read or navigate to the failing backup/monitor/security scan.
2. `Header.tsx:308` gates `"View All Notifications"` behind `isAdmin` and links to `/notifications` (`NotificationsPage`, which configures Webhook/Slack channels!). Operators (`manager` / `client` / non-admin `admin`) lack a dedicated Inbox page matching `GET /notifications/inbox` (`ROLES.CLIENT` in `apps/api/src/modules/notifications/notifications.controller.ts`).
3. `NotificationProcessor.createInAppNotification` (`apps/worker/src/processors/notification/notification.processor.ts:289-332`) always inserts `action_url: null`.

**Files:**
- Modify backend worker:
  - `apps/worker/src/processors/notification/notification.processor.ts` (add clean pure helper `buildInAppActionUrl(eventType, payload): string | null`)
  - `apps/worker/src/processors/notification/notification.processor.spec.ts` (test generated deep links per event type)
- Create/Modify frontend:
  - Create `apps/web/src/pages/InboxPage.tsx` + `apps/web/src/pages/inbox/hooks.ts` + `apps/web/src/pages/inbox/api.ts` (paginated in-app notifications, Unread/All filter, Mark Read / Mark All Read, direct jump button via `action_url`)
  - Modify `apps/web/src/App.tsx`: register lazy `/inbox` inside `PrivateRoute`
  - Modify `apps/web/src/components/layout/Header.tsx`: make each item clickable (`POST /notifications/inbox/:id/read`, invalidate `["notifications", "inbox"]`, navigate to `item.action_url || "/inbox"`), and always render footer link `<Link to="/inbox">Open Notification Inbox</Link>` for all authenticated users (keeping Settings link `/notifications` for Admins if helpful).
  - Modify `apps/web/src/components/layout/Header.notifications.spec.tsx`

- [x] **Step 1: Write failing tests in Worker & Header specs**
1. In `notification.processor.spec.ts`: assert `createInAppNotification` sets `action_url` for `"backup.failed"` (`/projects/${projectId}?tab=backups&env=${environmentId}` or `/backups`), `"monitor.down"` (`/monitors/${monitorId}` or `/monitors`), `"security.critical_found"` (`/projects/${projectId}?tab=security&env=${environmentId}`), `"invoice.overdue"` (`/invoices/${invoiceId}`), etc.
2. In `Header.notifications.spec.tsx`: assert clicking an unread notification item fires `POST /notifications/inbox/:id/read`, invalidates cache, and navigates to `item.action_url` (or `/inbox`); assert `"Open Notification Inbox"` link to `/inbox` renders for non-admin users too.

- [x] **Step 2: Run tests to verify failure**
Run:
```bash
pnpm --filter @bedrock-forge/worker test -- notification.processor.spec.ts
pnpm --filter @bedrock-forge/web test -- Header.notifications.spec.tsx
```

- [x] **Step 3: Implement worker `buildInAppActionUrl`, frontend `/inbox` page, and `Header.tsx` interaction**
Ensure all fields read from `payload` are safely narrowed (`typeof payload.projectId === "number" || typeof payload.projectId === "string"`) without `any`.

- [x] **Step 4: Run tests & type checks**
Run:
```bash
pnpm --filter @bedrock-forge/worker test -- notification.processor.spec.ts
pnpm --filter @bedrock-forge/web test -- Header.notifications.spec.tsx
pnpm --filter @bedrock-forge/web lint && pnpm --filter @bedrock-forge/worker lint
```

---

### Task 3.3: Fix `EnvironmentQuickBar` WP-Admin URL for Standard vs Bedrock WordPress

**Why:** `apps/web/src/pages/project-detail/EnvironmentQuickBar.tsx:129-131` unconditionally appends `/wp/wp-admin/` to every environment's URL, producing 404s on Standard WordPress sites whose admin lives at `/wp-admin/`. Meanwhile, `PluginScan.plugins` JSON (`prisma/schema.prisma:368`) already records `{ is_bedrock: boolean, plugins: [...] }` (used by `PluginsTab` and `SyncUpdates`).

**Design choice (state explicitly before implementing):**
Expose optional `is_bedrock?: boolean | null` cleanly on each environment returned by `GET /projects/:id` (derived from the latest `plugin_scans[0]` in the existing repository query — zero schema migration required, single-source-of-truth from real filesystem probes). In `EnvironmentQuickBar.tsx`, compute `getWpAdminUrl(currentEnv.url, currentEnv.is_bedrock)` using `/wp/wp-admin/` ONLY when `is_bedrock !== false`? Wait — think carefully: what should the default be when `is_bedrock == null` (never scanned yet)? Either check `currentEnv.is_bedrock === false ? "/wp-admin/" : "/wp/wp-admin/"` (preserving Bedrock-first Forge default until a scan identifies Standard WP) AND display a subtle tooltip `(Bedrock /wp/wp-admin/)` vs `(WordPress /wp-admin/)`! Verify how `ProjectsRepository` fetches `environments` first.

- [x] **Step 1: Inspect `ProjectsRepository` / `ProjectsService` `findOne` query**
Check what `GET /projects/:id` selects for `environments` (no extra N+1 query: include `plugin_scans: { orderBy: { scanned_at: "desc" }, take: 1, select: { plugins: true } }` or lightweight map in repository/service).

- [x] **Step 2: Write failing tests (API unit test + Web helper/component test)**
1. Web test (`apps/web/src/pages/project-detail/EnvironmentQuickBar.spec.tsx`):
   - `url: "https://shop.test"`, `is_bedrock: true` -> Admin href is `"https://shop.test/wp/wp-admin/"`
   - `url: "https://blog.test"`, `is_bedrock: false` -> Admin href is `"https://blog.test/wp-admin/"`
   - `url: "https://new.test/"`, `is_bedrock: null` -> trailing slash stripped properly, default Bedrock path `/wp/wp-admin/` with tooltip noting detection updates on plugin scan.
2. API test (`projects.service.spec.ts`): `findOne` maps `is_bedrock` boolean cleanly without leaking large `plugins` arrays in `GET /projects/:id`.

- [x] **Step 3: Implement backend mapping + frontend `getWpAdminUrl()` helper**

- [x] **Step 4: Run tests**
Run:
```bash
pnpm --filter @bedrock-forge/api test -- projects.service.spec.ts
pnpm --filter @bedrock-forge/web test -- EnvironmentQuickBar.spec.tsx
```

---

### Task 3.4: Dynamic Page Titles & Sortable Table `aria-sort`

**Why:** `document.title` currently remains `"Bedrock Forge"` across all routes, harming browser tab/history clarity, and `DataTable.tsx` sortable headers lack `aria-sort` attributes for screen readers.

**Files to modify:**
- `apps/web/src/components/layout/Header.tsx` or `apps/web/src/hooks/useDocumentTitle.ts` (update `document.title` based on current route / resolved breadcrumb resource label)
- `apps/web/src/components/crud/DataTable.tsx` (expose `aria-sort` on active sortable headers when sorting props are provided)

- [x] **Step 1: Write tests verifying route-based `document.title` update and `aria-sort` attribute on sorted header**
- [x] **Step 2: Implement and run `pnpm --filter @bedrock-forge/web test -- Header.shell.spec.tsx && pnpm --filter @bedrock-forge/web lint`.

---

## Phase 4: Daily Operational Workflow Simplification

### Task 4.1: Make Project `BackupsTab` Directly Actionable Inline

**Why:** Currently `apps/web/src/pages/project-detail/backups/BackupsTab.tsx` only renders an `"Open Backup Center"` link pointing out to `/backups?...` plus the Backup Schedule card. Operators inside a project cannot view the environment's recent backups, trigger a one-click backup, download an archive, or trigger Restore without losing project context.

**Files:**
- Modify / Create inside `apps/web/src/pages/project-detail/backups/`:
  - `api.ts` (API functions fetching environment backups, creating backup, restoring backup, deleting backup — reuse exact endpoints already used in `BackupsPage.tsx`!)
  - `hooks.ts` (TanStack Query hooks + mutations invalidating environment backups, backup schedule, and Action Center / jobs)
  - `BackupsTab.tsx` (compose `<ManualBackupTriggerCard>`, `<BackupScheduleCard>`, and `<BackupsList />` right inline for the selected environment, keeping a secondary `"View Fleet Backups"` link to `/backups`)
- Inspect first: `apps/web/src/pages/BackupsPage.tsx` & `apps/web/src/pages/project-detail/backups/components/BackupsList.tsx` & `apps/web/src/lib/backup-links.ts` so endpoints, query keys, and restore modals are reused cleanly instead of duplicated!

- [x] **Step 1: Write failing test in `apps/web/src/pages/project-detail/backups/BackupsTab.spec.tsx`**
Verify:
- Renders recent backups for the selected environment directly inside Project Detail -> Backups tab.
- Clicking `"Backup Now"` opens/triggers backup creation for `selectedEnvId` with existing database/files/destination presets.
- Clicking `"Restore"` on a completed backup opens restore confirmation dialog without leaving `/projects/:id`.

- [x] **Step 2: Run test to verify failure**
Run: `pnpm --filter @bedrock-forge/web test -- BackupsTab.spec.tsx`

- [x] **Step 3: Implement colocated `api.ts`, `hooks.ts`, and reusable inline `BackupsTab.tsx` view**
Reuse `BackupsList` (already inside `project-detail/backups/components/BackupsList.tsx` — verify its props!) and `ExecutionLogPanel` / restore confirmation dialog.

- [x] **Step 4: Run tests & build**
Run: `pnpm --filter @bedrock-forge/web test -- BackupsTab.spec.tsx BackupsPage.spec.tsx && pnpm --filter @bedrock-forge/web lint`.

---

### Task 4.2: Improve Sync Flow Ergonomics (`PushPanel` & `UpdatesSyncPanel`)

**Why:**
1. In `PushPanel.tsx`, when Google Drive mode is used or target env lacks a configured `google_drive_folder_id` (or backup path / SSH requirement fails in preflight), the operator sees a warning without a single-click link to jump to the target environment's settings (`?tab=environments&env=${targetEnvId}`) to fix it.
2. After a sync/promote job finishes inside `JobProgressPanel`, operators want `"Sync History"` in `SyncTab` and `PluginScan` / `ThemeScan` caches invalidated immediately so they don't need a manual page refresh.

**Files:**
- Modify:
  - `apps/web/src/pages/project-detail/sync/components/PushPanel.tsx`
  - `apps/web/src/pages/project-detail/sync/components/UpdatesSyncPanel.tsx`
  - `apps/web/src/pages/project-detail/sync/SyncTab.tsx`
- Test:
  - `apps/web/src/pages/project-detail/sync/components/PushPanel.spec.tsx`
  - `apps/web/src/pages/project-detail/sync/components/UpdatesSyncPanel.spec.tsx`

- [x] **Step 1: Add failing tests to `PushPanel.spec.tsx`**
Verify:
- When a preflight check returns `google_drive_folder_id` / environment configuration failure, an actionable `"Configure Environment"` link/button routes directly to `?tab=environments&env=${targetEnvId}` (or invokes `onConfigureTarget`).
- Completing sync invalidates `["sync-history", projectId]` and `["projects", projectId]` caches.

- [x] **Step 2: Run test to verify failure**
Run: `pnpm --filter @bedrock-forge/web test -- PushPanel.spec.tsx`

- [x] **Step 3: Implement actionable preflight fix shortcuts & automatic cache invalidations**
Parse preflight check IDs / error codes cleanly; reuse `useSearchParams` or `<Link>` for direct jump to target environment setup.

- [x] **Step 4: Run tests**
Run: `pnpm --filter @bedrock-forge/web test -- PushPanel.spec.tsx UpdatesSyncPanel.spec.tsx`.

---

### Task 4.3: Detailed Per-Plugin Bulk Operation Reporting & Mobile Project Navigation

**Why:**
1. `PluginsTab.tsx:704` swallows bulk action failures inside a generic toast (`"Some deletions might have failed."`) instead of reporting which plugin slugs succeeded vs failed and why via `parseErrorExplanation`.
2. `ProjectDetailPage.tsx:902-943` uses a plain unstyled native `<select id="project-area">` on mobile alongside 12 horizontal tabs, inconsistent with the app's Radix `<Select>` design system and losing visual tab icons/badges.

**Files:**
- Modify:
  - `apps/web/src/pages/project-detail/plugins/PluginsTab.tsx` (and extracted `usePluginBulkActions` hook)
  - `apps/web/src/pages/ProjectDetailPage.tsx` (replace raw `<select id="project-area">` with Radix `<Select>` matching `EnvironmentQuickBar` styling, with grouped sections: `Deploy & Sync`, `WordPress Assets`, `Operations & Security`)
- Test:
  - `apps/web/src/pages/project-detail/plugins/PluginsTab.spec.tsx`
  - `apps/web/src/pages/ProjectDetailPage.spec.tsx`

- [x] **Step 1: Write failing tests**
- In `PluginsTab.spec.tsx`: mock partial bulk failure (`Promise.allSettled` where 1 of 2 plugin deletions rejects with API error); assert UI/toast explicitly names the failed plugin slug(s) and translated error cause instead of generic `"Some deletions might have failed."`.
- In `ProjectDetailPage.spec.tsx`: assert mobile switcher renders accessible Radix combobox with grouped tab options and switches active tab query param.

- [x] **Step 2: Run tests to verify failure**
Run: `pnpm --filter @bedrock-forge/web test -- PluginsTab.spec.tsx ProjectDetailPage.spec.tsx`

- [x] **Step 3: Implement per-plugin bulk outcome reporting (`Promise.allSettled` summary banner/toast) & Radix `<Select>` mobile tab switcher**

- [x] **Step 4: Run tests & lint**
Run: `pnpm --filter @bedrock-forge/web test -- PluginsTab.spec.tsx ProjectDetailPage.spec.tsx && pnpm --filter @bedrock-forge/web lint`.

---

## Phase 5: Frontend Modularity & `AGENTS.md` Architecture Alignment

> **Important:** Modularize incrementally — one module per PR/step, preserving all exported component names and props until wrappers are removed at the end of Phase 5. Follow `AGENTS.md` §2 (`colocated api.ts / hooks.ts / types.ts`) strictly.

### Task 5.1: Reorganize `RemoteOpsTab` (`828L`) into Sub-Tabs with Unsaved `.env` Guard

**Why:** `RemoteOpsTab.tsx` stacks File Browser, `.env` Editor, Remote Logs, and Environment Notes vertically in one 828-line file with raw `api` calls and no unsaved-changes protection if the user edits `.env` and clicks away to another environment.

**Files:**
- Create:
  - `apps/web/src/pages/project-detail/remote-ops/types.ts`
  - `apps/web/src/pages/project-detail/remote-ops/api.ts`
  - `apps/web/src/pages/project-detail/remote-ops/hooks.ts`
  - `apps/web/src/pages/project-detail/remote-ops/components/EnvEditorPanel.tsx`
  - `apps/web/src/pages/project-detail/remote-ops/components/FileBrowserPanel.tsx`
  - `apps/web/src/pages/project-detail/remote-ops/components/LogsViewerPanel.tsx`
  - `apps/web/src/pages/project-detail/remote-ops/components/EnvNotesPanel.tsx`
  - `apps/web/src/pages/project-detail/remote-ops/RemoteOpsTab.tsx`
- Modify: `apps/web/src/pages/ProjectDetailPage.tsx` (lazy import from `./project-detail/remote-ops/RemoteOpsTab`)
- Delete: old monolithic `apps/web/src/pages/project-detail/RemoteOpsTab.tsx`
- Test: `apps/web/src/pages/project-detail/remote-ops/RemoteOpsTab.spec.tsx`

- [x] **Step 1: Write failing tests in `RemoteOpsTab.spec.tsx`**
Verify:
- Renders horizontal sub-tabs (`Files`, `.env Editor`, `Logs`, `Notes`) preserving URL or local sub-tab state cleanly.
- Modifying `.env` content sets dirty state; switching environment/sub-tab prompts a Radix confirmation dialog before discarding unsaved `.env` changes.

- [x] **Step 2: Run test to verify failure**
Run: `pnpm --filter @bedrock-forge/web test -- RemoteOpsTab.spec.tsx`

- [x] **Step 3: Extract `types.ts`, `api.ts`, `hooks.ts` (TanStack Query), sub-panels, and sub-tab container**

- [x] **Step 4: Run tests & build**
Run: `pnpm --filter @bedrock-forge/web test -- RemoteOpsTab.spec.tsx && pnpm --filter @bedrock-forge/web build`.

---

### Task 5.2: Incrementally Modularize Top Oversized Pages & Audit `useEffect` Hooks

**Why:** Files exceeding 800–2,100 lines (`PluginsTab.tsx` 2,147L, `ProjectsPage.tsx` 1,612L, `SecurityTab.tsx` 1,334L, `ProjectDetailPage.tsx` 1,297L, `ServerDetailPage.tsx` 1,170L, `MonitorsPage.tsx` 1,000L, `InvoicesPage.tsx` 996L, `GitDeployTab.tsx` 969L, `DashboardPage.tsx` 935L, `BackupsPage.tsx` 930L) currently contain ~85 `useEffect` hooks across `pages/`, making changes risky and hard to review.

**Scope per sub-step (keep each refactor focused & test-backed):**
1. **`PluginsTab` (`2,147L` -> subfolder modules):** Extract `plugins/api.ts`, `plugins/hooks.ts` (including `usePluginBulkActions`), `plugins/components/PluginsToolbar.tsx`, `plugins/components/PluginsTable.tsx`, `plugins/components/PluginActionsDialog.tsx`, `plugins/components/ComposerUpdatesCard.tsx`. Target `PluginsTab.tsx < 350L`.
2. **`ProjectsPage` (`1,612L` -> `projects/`):** Extract `projects/api.ts`, `projects/hooks.ts`, `projects/components/ProjectCard.tsx`, `projects/components/ProjectsFiltersBar.tsx`, `projects/components/CreateProjectDialog.tsx`. Target `ProjectsPage.tsx < 350L`.
3. **`SecurityTab` (`1,334L` -> `security/`):** Extract colocated `api.ts`, `hooks.ts`, `FindingsPanel.tsx`, `HardeningPanel.tsx`, `AuditLogsPanel.tsx`.
4. **`ServerDetailPage` (`1,170L`), `MonitorsPage` (`1,000L`), `BackupsPage` (`930L`), `InvoicesPage` (`996L`):** Extract colocated `api.ts` and `hooks.ts` per `AGENTS.md` §2/§6; replace state-syncing `useEffect` calls (where props/query-params/data are copied into redundant `useState`) with derived state or controlled query selectors.

- [x] **Step 1: Verify baseline tests pass before each file split**
Run: `pnpm --filter @bedrock-forge/web test`

- [x] **Step 2: Split one target page/tab at a time cleanly into `api.ts`, `hooks.ts`, `types.ts`, and `components/`**
For each module split:
- Zero behavior changes other than removing dead `useEffect` state-mirroring bugs.
- Every hook has explicit TypeScript return types (`AGENTS.md` §4).
- Existing tests (`PluginsTab.spec.tsx`, `MonitorsPage.spec.tsx`, `BackupsPage.spec.tsx`, `DashboardPage.spec.tsx`, `operational-pages.test.tsx`) continue to pass without weakening assertions.

- [x] **Step 3: Audit `useEffect` reduction**
Verify via `grep -rn "useEffect(" apps/web/src/pages/ | wc -l` that only legitimate external-DOM/WebSocket/timer synchronization effects remain.

- [x] **Step 4: Run full web verification**
Run:
```bash
pnpm --filter @bedrock-forge/web lint
pnpm --filter @bedrock-forge/web test
pnpm --filter @bedrock-forge/web build
```

---

### Task 5.3: Remove Redundant 2-Line Re-Export Wrapper Files

**Why:** `apps/web/src/pages/project-detail/` (`SyncTab.tsx`, `EnvironmentsTab.tsx`, `PluginsTab.tsx`, `ToolsTab.tsx`, `BackupsTab.tsx`) and `apps/web/src/pages/settings/` (`BackupTab.tsx`, `IntegrationsTab.tsx`, `AutomationTab.tsx`, `PluginsTab.tsx`, `CustomPluginsSettings.tsx`, `AdvancedTab.tsx`, `AccountTab.tsx`, `BillingTab.tsx`) hold 13 empty 2-line `export { X } from "./x/X"` indirection files left over from earlier reorganizations.

- [x] **Step 1: Find all imports referencing the 13 wrapper paths**
Run `grep -rnE "project-detail/(SyncTab|EnvironmentsTab|PluginsTab|ToolsTab|BackupsTab)|settings/(BackupTab|IntegrationsTab|AutomationTab|PluginsTab|CustomPluginsSettings|AdvancedTab|AccountTab|BillingTab)" apps/web/src/`.

- [x] **Step 2: Update all import paths (in `ProjectDetailPage.tsx`, `SettingsPage.tsx`, tests) directly to the canonical subfolder paths (`./sync/SyncTab`, etc.) and delete the 13 wrapper files**

- [x] **Step 3: Run full verification across all workspaces**
Run:
```bash
pnpm --filter @bedrock-forge/web lint
pnpm --filter @bedrock-forge/web test
pnpm --filter @bedrock-forge/web build
pnpm --filter @bedrock-forge/api test && pnpm --filter @bedrock-forge/api lint && pnpm --filter @bedrock-forge/api build
pnpm --filter @bedrock-forge/worker test && pnpm --filter @bedrock-forge/worker lint && pnpm --filter @bedrock-forge/worker build
```
Expected: zero TypeScript errors, zero lint issues, zero failing or skipped tests across `@bedrock-forge/web`, `@bedrock-forge/api`, and `@bedrock-forge/worker`.
