# Full UI/UX & Visual System Overhaul Plan

**Branch:** `feat/safety-preflight-hardening` (local only — do NOT push or deploy)  
**Design Style:** Swiss-grid Precision Ops Console (minimal surface noise, crisp `1px` borders, clear light/dark surface layering, semantic color restraint, aligned control heights, legible `>= 12px` metadata).

---

## Baseline Measurements (Measured via codebase scan)

| Smell / Defect | Count | Primary Locations |
|---|---:|---|
| Missing Tailwind v4 `@custom-variant dark` | 1 global bug | `apps/web/src/index.css` (all `dark:*` utilities compile to `@media(prefers-color-scheme:dark)` instead of `.dark`) |
| Dead Radix enter/exit keyframes (`animate-in`/`out`) | 26 hits | `Dialog`, `Sheet`, `Select`, `DropdownMenu`, `Tooltip`, `Toast`, `BulkActionsBar`, `StateViews` |
| Raw palette colors instead of semantic tokens | 256 hits | `pages/security/*` (189), `pages/settings/*` (25), top-level `pages/*` (24), `components/*` (12) |
| Sub-12px micro-typography (`text-[9/10/11px]`) | 238 hits | `project-detail/*` (77), `security/*` (54), `settings/*` (29), `pages/*` (25), `components/*` (24), `dashboard/*` (14) |
| Sub-32px cramped buttons (`h-6` / `h-7`) | 59 hits | `project-detail/*` (38), `security/*` (11), `settings/*` (3), `components/*` (3), `pages/*` (3) |
| `transition-all` layout-thrashing classes | 46 hits | `pages/*` (16), `project-detail/*` (10), `components/*` (6), `security/*` (6), `settings/*` (4) |
| Mismatched raw `border rounded-lg overflow-hidden` boxes | 9 hits | `BackupsPage`, `ReportsPage`, `DataTable` error box, `PluginsTab`, `GithubCatalogCard`, `MustUsePluginsCard`, `GdriveStorage`, `ServerEnvironmentsTab` |
| Unstyled / missing focus rings (`focus:outline-none`) | 6+ hits | `DialogPrimitive.Close`, `SheetClose`, `ToastClose`, custom `<button>` elements |

---

## Batch Execution Plan

### Batch 1 — Design Tokens, Shell & Shared UI/CRUD Primitives
**Files:**
- `apps/web/src/index.css`
- `apps/web/src/hooks/usePrefersReducedMotion.ts` (new lightweight hook for JS/Recharts animation suppression)
- `apps/web/src/components/charts/ChartTooltip.tsx` (unified dark/light Recharts tooltip + axis defaults)
- `apps/web/src/components/ui/button.tsx`, `input.tsx`, `textarea.tsx`, `card.tsx`, `badge.tsx`, `status-badge.tsx`, `dialog.tsx`, `sheet.tsx`, `select.tsx`, `dropdown-menu.tsx`, `tabs.tsx`, `toast.tsx`, `tooltip.tsx`, `progress.tsx`, `skeleton.tsx`, `alert-dialog.tsx`, `bulk-actions-bar.tsx`, `EmptyState.tsx`, `execution-log-panel.tsx`
- `apps/web/src/components/crud/DataTable.tsx`, `PageHeader.tsx`, `SearchBar.tsx`, `Pagination.tsx`, `StateViews.tsx`
- `apps/web/src/components/layout/AppLayout.tsx`, `Sidebar.tsx`, `Header.tsx`
- `apps/web/src/components/CommandPalette.tsx`, `ActionCenter.tsx`, `ResourceActivityFeed.tsx`

**Key Changes:**
1. Add `@custom-variant dark (&:where(.dark, .dark *));` and `color-scheme: light` / `color-scheme: dark` in `index.css`.
2. Tune `:root` / `.dark` `--secondary` vs `--muted` lightness separation, `--warning` light-mode contrast, and scrollbar styling for all scroll containers.
3. Add CSS `@keyframes` & utilities for `animate-in`, `animate-out`, `fade-in-0`, `fade-out-0`, `zoom-in-95`, `zoom-out-95`, `slide-in-from-*`, `slide-out-to-*` honoring `prefers-reduced-motion`.
4. Suppress redundant browser native `input[type="search"]` cancel icons and tighten `.tabular-nums` (rely on native Tailwind utility).
5. Unify heights & geometry (`h-9 rounded-lg` default / `h-8 rounded-lg` `sm` / `h-8 w-8` compact icon actions; `Textarea` matching `Input` radius & focus ring; `DialogContent` supporting `hideCloseButton`; `DialogFooter` mobile `gap-2`; `shadow-black/*` replacing `shadow-foreground/10`).
6. Shell polish: `min-w-0` on `AppLayout` & `Header`, scrollable `NotificationBell` popover (`max-h-[70dvh]`), uniform container max-width (`max-w-[1440px] mx-auto w-full pb-10`) inside `<main>`, shared SVG brand badge instead of raw `"B"` box, OS-aware shortcut hint in Header search pill, and consistent single-source dark/light toggle.

### Batch 2 — Core & Operations Overview Pages
**Files:** `LoginPage.tsx`, `NotFoundPage.tsx`, `DashboardPage.tsx`, `dashboard/components/EnvironmentsQuickGrid.tsx`, `FailedJobsAssistant.tsx`, `QuickBackupDialog.tsx`, `ProblemsPage.tsx`, `ActivityPage.tsx`, `NotificationsPage.tsx`, `InboxPage.tsx`, `AuditLogsPage.tsx`.

**Key Changes:**
- `NotFoundPage`: fix viewport sizing inside `AppLayout` (`min-h-[calc(100dvh-8rem)]`).
- `LoginPage`: brand mark consistency, clean email placeholder, accessible error summary / field focus ring, mono OTP styling.
- `DashboardPage` & `dashboard/*`: uniform `Card` elevation/headers, eliminate `py-0.2`, replace tiny `h-6`/`h-7` action buttons with `h-8`, semantic tokens across attention/alerts, Recharts loading skeleton + shared `ChartTooltip` + `PieChart` tooltip + `usePrefersReducedMotion`.
- `ProblemsPage` & `InboxPage`: `<Tabs>` / crisp segmented controls with clear active contrast, stacked mobile-friendly cards instead of squeezed 4-badge flex rows, semantic warning borders (`border-l-warning text-warning`).
- `ActivityPage` & `NotificationsPage`: replace raw `<table>`, custom progress bars, bespoke pagination, raw `<input type="checkbox">`, and dark-only `bg-red-950/70` pills with shared `DataTable`, `Pagination`, `Progress`, `Checkbox`, `<StatusBadge>`, and clear navigation naming (`Notification Channels` vs `Notification Inbox`).
- `AuditLogsPage`: remove `p-4.5`, standardize filter heights and metadata toggle sizing (`h-8`), clean dark-mode `<input type="date">`.

### Batch 3 — Projects List & Project Detail Sections (All 12 Tabs)
**Files:** `ProjectsPage.tsx`, `projects/*`, `ProjectDetailPage.tsx`, `project-detail/EnvironmentQuickBar.tsx`, `ProjectHistoryTab.tsx`, `DriftTab.tsx`, `ThemesTab.tsx`, `WpCoreTab.tsx`, `GitDeployTab.tsx`, `project-detail/plugins/*`, `project-detail/sync/*`, `project-detail/backups/*`, `project-detail/tools/*`, `project-detail/security/*`, `project-detail/environments/*`, `project-detail/remote-ops/*`.

**Key Changes:**
- Polish `ProjectsPage` filter toolbar spacing/alignment, card grid metadata density, and badge readability (`>= 12px` labels).
- Unify `ProjectDetailPage` metadata cards, quick-links readability/touch behavior, and smooth horizontal scrollable/grouped desktop tab rail (`rounded-xl border bg-muted/50`) without cramped line breaks.
- Eliminate the 38 `h-6`/`h-7` buttons, 77 micro-text spans, `raw_table_box` mismatches, and remaining raw color classes across `PluginsTab`, `GithubCatalogCard`, `MustUsePluginsCard`, `VersionCompareTable`, `GitDeployTab`, `DriftTab`, `ThemesTab`, `WpCoreTab`, `ImportFromServerDialog`, `ToolsTab`, `SecurityTab`, `RemoteOpsTab`, `BackupsTab`, `EnvironmentsTab`.

### Batch 4 — Infrastructure, Security Center, Billing & Settings Sections
**Files:** `ServersPage.tsx`, `ServerDetailPage.tsx`, `server-detail/*`, `MonitorsPage.tsx`, `monitors/*`, `MonitorDetailPage.tsx`, `BackupsPage.tsx`, `DomainsPage.tsx`, `LighthousePage.tsx`, `MaintenanceWindowsPage.tsx`, `SecurityPage.tsx` + `pages/security/*`, `ClientsPage.tsx`, `ClientDetailPage.tsx`, `InvoicesPage.tsx`, `invoices/*`, `InvoiceDetailPage.tsx`, `PackagesPage.tsx`, `TagsPage.tsx`, `UsersPage.tsx`, `ReportsPage.tsx`, `SettingsPage.tsx` + `pages/settings/*`.

**Key Changes:**
- `SecurityPage` + `pages/security/*`: replace all **189 raw palette colors** (`FindingDetailDrawer`, `FindingsTab`, `IncidentsTab`, `BaselineDriftTab`, `RemediationModal`, `AlertRulesTab`, `WatcherTab`, `components.tsx`, `SecurityLogsTab`) with semantic tokens + unified `<StatusBadge>`/`SeverityBadge`, lift `text-[10px]` labels, unify table boxes & `ScheduleTabs` wrappers, and unify `SecurityTrendChart` + `SecurityScoreGauge` tooltip/reduced-motion behavior.
- `SettingsPage` + `pages/settings/*`: replace mobile raw `<select>` with `<Select>`, standardize `<TabsList>` without `transition-all`, clean raw colors & micro-text in `PageSpeedIntegration`, `TwoFactorAuthForm`, `PluginsTable`, `InventoryDialog`, `GdriveStorage`, `QuickRegisterForm`, `SecurityCredentialsForm`.
- `MaintenanceWindowsPage`, `BackupsPage`, `LighthousePage`, `MonitorDetailPage`, `ServersPage`, `ServerDetailPage`, `ClientsPage`, `ClientDetailPage`, `InvoicesPage`, `InvoiceDetailPage`, `PackagesPage`, `ReportsPage`: eliminate double borders (`MaintenanceWindowsPage`), move `PageHeader` description cleanly into `description` prop, upgrade raw `<table>` and `<Progress>` (`BackupsPage`, `ReportsPage`, `ServerEnvironmentsTab`), unify `ChartTooltip` & skeletons on `LighthousePage` & `MonitorDetailPage`, replace raw colors in `InvoiceDetailPage` / `ServersPage` / `PackagesPage`.

---

## Verification Gate (Local Only)
1. Run codebase smell count scan again — confirm **0** `transition-all`, **0** missing `dark` variant issues, **0** raw `red-/green-/amber-/yellow-/emerald-/slate-/...` colors (except intentional tag color presets where user hex swatches apply), **0** `h-6`/`h-7` cramped action buttons, minimal/justified `<12px` usage (only `<kbd>` caps if any).
2. Run `@bedrock-forge/shared build`, `@bedrock-forge/web lint && test && build`, `@bedrock-forge/api lint && test && build`, `@bedrock-forge/worker lint && test && build`.
3. Rebuild and restart local Docker (`bedrock-forge/forge:latest` + `bedrock-forge/web:latest`), verify `http://127.0.0.1:3002/` and `http://127.0.0.1:3001/health` return `200`, and keep everything committed locally with zero `git push` or `./deploy.sh`.
