# UI/UX & Dashboard Modernization Implementation Plan

> **For agentic workers:** Execute task-by-task following TDD (`Vitest` + `@testing-library/react`), `AGENTS.md`, and `docs/reference/DESIGN_RULES.md`. Every task ends with passing Vitest + `tsc --noEmit` verification and a focused Conventional Commit.

**Goal:** Unify `@bedrock-forge/web` around a disciplined semantic color and typography system, modernize the App Shell (`Header`, `Sidebar`, `PageHeader`, `StatusBadge`), and transform `DashboardPage` into an action-first, truthful, filterable operations cockpit.

**Architecture:** Establish canonical tokens in `apps/web/src/index.css` and `apps/web/index.html`, extract shared `<StatusBadge />` and upgraded `<PageHeader />` components, modernize `Header`/`Sidebar` ergonomics, refactor `DashboardPage` and its colocated widgets cleanly with full RTL test coverage, and eliminate hardcoded Tailwind color classes across high-traffic operational views.

**Tech Stack:** React 19, TypeScript (strict), Tailwind CSS v4 (`@theme inline`), shadcn/ui + Radix Primitives, Recharts, TanStack Query v5, Vitest + `@testing-library/react`.

**Spec / Design Rules:** `docs/reference/DESIGN_RULES.md`

## Global Constraints

- Follow `AGENTS.md`: never put API data in Zustand (`auth.store.ts` / `ui.store.ts` hold UI/auth state only); keep strict TypeScript (`any` / `as any` forbidden).
- Preserve existing accessibility contracts tested by `Header.notifications.spec.tsx` (`Notifications` / `Notifications, N unread` aria-labels), `operational-pages.test.tsx`, and `App.auth.spec.tsx`.
- Every hardcoded color replaced must map cleanly to `--primary`, `--success`, `--warning`, `--destructive`, `--info`, `--muted`, or `--chart-*` so both Light and Dark themes render harmoniously.

## Review Focus

1. **`QuickBackupDialog` state sync:** Re-opening `QuickBackupDialog` with different `initialEnvId` values must sync `selectedEnvId` instead of retaining stale state from an earlier open.
2. **Dashboard null telemetry accuracy:** When `monitors.avgUptime` is `null` or `healthScores` is empty/loading, render `—` and `0` counts rather than fake `"100%"` or `envs.length` Healthy fallbacks.
3. **Header accessibility & logout contract:** Moving Sign out / Dark mode into a compact User Account Menu must keep `aria-label` contracts for `NotificationBell` intact and stay keyboard-accessible.
4. **Sidebar role gating & mobile sheet:** Collapsed tooltips, mobile `Sheet` drawer auto-close on navigation, and `ROLE_HIERARCHY` filtering must remain intact.
5. **Large fleet pagination/filtering:** `EnvironmentsQuickGrid` filtering (`type`, `search`, `needs-attention`) must handle zero-match filter states cleanly without hiding the filter controls.

---

### Task 1: Foundation Color Tokens, Typography & Motion Floor

**Files:**
- Modify: `apps/web/index.html`
- Modify: `apps/web/src/index.css`
- Modify: `apps/web/src/components/ui/card.tsx`
- Modify: `apps/web/src/components/crud/PageHeader.tsx`

- [ ] **Step 1:** Update `apps/web/index.html` to include `Inter` and `JetBrains Mono` Google Fonts (`display=swap`) cleanly without blocking render, and set default font-family tokens (`--font-sans`, `--font-mono`) + chart tokens (`--chart-1`..`--chart-5`) in `apps/web/src/index.css`, refine dark mode surface/border contrast (`222 32% 7%` background, `222 28% 10%` card, `220 22% 18%` border), and add `@media (prefers-reduced-motion: reduce)`.
- [ ] **Step 2:** Normalize `CardTitle` in `apps/web/src/components/ui/card.tsx` from `text-2xl` to `text-sm font-semibold` (consistent with how all cards actually use it) and upgrade `PageHeader` in `apps/web/src/components/crud/PageHeader.tsx` to support optional `description`, `badge`, and clean non-gradient `text-2xl font-bold tracking-tight text-foreground` typography.
- [ ] **Step 3:** Run `pnpm --filter @bedrock-forge/web lint && pnpm --filter @bedrock-forge/web test` to ensure existing pages & tests compile and pass.
- [ ] **Step 4:** Commit `feat(web): unify semantic design tokens, typography, and PageHeader`.

---

### Task 2: Unified `StatusBadge` Component & Tokenized UI Primitives

**Files:**
- Create: `apps/web/src/components/ui/status-badge.tsx`
- Create: `apps/web/src/components/ui/status-badge.spec.tsx`
- Modify: `apps/web/src/pages/LoginPage.tsx` (align subtle focus/brand framing with design tokens)

- [ ] **Step 1:** Write failing Vitest tests in `apps/web/src/components/ui/status-badge.spec.tsx` asserting semantic variant rendering and labels across operational statuses (`completed`/`online`/`healthy`/`production`, `active`/`running`/`queued`/`staging`, `warning`/`degraded`/`expiring`, `failed`/`offline`/`critical`, `cancelled`/`archived`/`bedrock`).
- [ ] **Step 2:** Run `pnpm --filter @bedrock-forge/web test -- src/components/ui/status-badge.spec.tsx` to confirm FAIL.
- [ ] **Step 3:** Implement `<StatusBadge />` wrapping `Badge` with normalized status lookup, optional custom label, optional pulse/dot indicator, and `capitalize` formatting.
- [ ] **Step 4:** Re-run `status-badge.spec.tsx` and verify PASS, then commit `feat(web): add unified StatusBadge component`.

---

### Task 3: App Shell & Navigation UX (`Header`, `Sidebar`, `Breadcrumb`)

**Files:**
- Modify: `apps/web/src/components/layout/Header.tsx`
- Modify: `apps/web/src/components/layout/Sidebar.tsx`
- Create: `apps/web/src/components/layout/Header.shell.spec.tsx`

- [ ] **Step 1:** Write failing Vitest tests in `apps/web/src/components/layout/Header.shell.spec.tsx` covering:
  - Readable kebab-case breadcrumbs (`/audit-logs` → `Dashboard / Audit Logs`, `/maintenance-windows` → `Dashboard / Maintenance`) with clickable `/dashboard` root link.
  - Compact User Account dropdown menu containing user name/email, role, theme toggle (`Dark mode` / `Light mode`), Account Settings link, and `Sign out` action calling `/auth/logout` and clearing auth store.
- [ ] **Step 2:** Run `Header.shell.spec.tsx` and `Header.notifications.spec.tsx` to verify new tests FAIL cleanly.
- [ ] **Step 3:** Update `Header.tsx`:
  - Map kebab-case route labels using `NAVIGATION_PAGES`, include `Dashboard` home crumb on subpages.
  - Add User Account dropdown button (`UserAccountMenu`) with theme switcher, `/settings?tab=account` link, and `Sign out`.
  - Use semantic tokens (`bg-success`, `bg-warning`, `bg-destructive`) instead of `bg-green-500` / `bg-amber-400` / `bg-red-500` in `WsStatusDot`.
  - Refine `Sidebar.tsx` active indicator (left accent rail + subtle semantic contrast, clean user role pill).
- [ ] **Step 4:** Re-run `Header.shell.spec.tsx`, `Header.notifications.spec.tsx`, and `pnpm --filter @bedrock-forge/web lint` and verify PASS.
- [ ] **Step 5:** Commit `feat(web): refine Header account menu, breadcrumbs, and Sidebar active states`.

---

### Task 4: Dashboard Action-First Redesign & Widget Upgrades

**Files:**
- Modify: `apps/web/src/pages/DashboardPage.tsx`
- Modify: `apps/web/src/pages/dashboard/components/EnvironmentsQuickGrid.tsx`
- Modify: `apps/web/src/pages/dashboard/components/FailedJobsAssistant.tsx`
- Modify: `apps/web/src/pages/dashboard/components/QuickBackupDialog.tsx`
- Create: `apps/web/src/pages/DashboardPage.spec.tsx`

- [ ] **Step 1:** Write failing Vitest tests in `apps/web/src/pages/DashboardPage.spec.tsx` covering:
  - Truthful telemetry: displays `—` (not `100%`) when `monitors.avgUptime` is `null`; displays `0` Healthy / `0` Warning / `0` Critical (including Critical row!) when `healthScores` has critical or empty items.
  - Action-first triage: renders unified top triage section containing both `FailedJobsAssistant` and `Priority Attention` items when issues exist, and hides triage alert banner cleanly when healthy.
  - `EnvironmentsQuickGrid`: filters environments by search query, environment type (`production` / `staging`), or missing Drive readiness (`attention`), handles empty filter match with Clear filter button, caps initial grid display with "Show all" toggle when > 8 environments exist.
  - `QuickBackupDialog`: updates selected environment when `initialEnvId` changes across opens.
- [ ] **Step 2:** Run `pnpm --filter @bedrock-forge/web test -- src/pages/DashboardPage.spec.tsx` to confirm FAIL.
- [ ] **Step 3:** Refactor `DashboardPage.tsx`, `EnvironmentsQuickGrid.tsx`, `FailedJobsAssistant.tsx`, and `QuickBackupDialog.tsx`:
  - Replace all hardcoded palette classes (`emerald`, `blue`, `teal`, `indigo`, `purple`, `amber`, `rose`, `sky`) with semantic CSS tokens & `<StatusBadge />`.
  - Use `<PageHeader />` with unified operational pulse badge, clean 4-card KPI strip (`tabular-nums`, honest subtexts, zero rainbow icons), conditional Urgent Triage Band (Failed Jobs + Priority Attention), filterable/bounded `EnvironmentsQuickGrid`, tokenized Activity BarChart (`--chart-1`) + 3-tier Fleet Health Donut (`Healthy`, `Warning`, `Critical` + avg score), and live progress-enabled Recent Operations Stream.
  - Remove unused `activeTab` state in `DashboardPage.tsx` and sync `selectedEnvId` in `QuickBackupDialog.tsx`.
- [ ] **Step 4:** Re-run `DashboardPage.spec.tsx` and verify PASS.
- [ ] **Step 5:** Commit `feat(web): redesign Dashboard UX with action-first triage, filters, and unified tokens`.

---

### Task 5: Cross-App Semantic Token & StatusBadge Unification

**Files:**
- Modify high-offender operational views identified by grep:
  - `apps/web/src/pages/MonitorsPage.tsx`
  - `apps/web/src/pages/MonitorDetailPage.tsx`
  - `apps/web/src/pages/ProjectsPage.tsx`
  - `apps/web/src/pages/ProjectDetailPage.tsx`
  - `apps/web/src/pages/project-detail/EnvironmentQuickBar.tsx`
  - `apps/web/src/pages/project-detail/DriftTab.tsx`
  - `apps/web/src/pages/project-detail/plugins/PluginsTab.tsx`
  - `apps/web/src/pages/NotificationsPage.tsx`

- [ ] **Step 1:** Audit hardcoded color utilities across these operational pages and migrate status badges/dots/banners cleanly to `<StatusBadge />` and `success` / `warning` / `destructive` / `info` / `primary` / `muted` semantic tokens.
- [ ] **Step 2:** Verify `operational-pages.test.tsx`, `BackupsPage.spec.tsx`, and `BackupsPage.delete-guard.spec.tsx` stay green alongside full `tsc --noEmit`.
- [ ] **Step 3:** Commit `refactor(web): unify semantic status tokens across operational pages`.

---

### Task 6: Final Verification & Pull Request

- [ ] **Step 1:** Run full `@bedrock-forge/web` verification (`lint`, `test`, `build`) plus workspace `api`/`worker` `lint` & `test` sanity checks.
- [ ] **Step 2:** Update `docs/reference/DESIGN_RULES.md` if any component API changed during implementation, commit if updated, and open a PR on `garamahq/bedrock-forge` (or `origin` + push `feat/ui-ux-dashboard-redesign` cleanly).
