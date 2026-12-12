# Projects, Dashboard & Sidebar UI/UX Overhaul Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix all remaining layout, visual hierarchy, density, accessibility, and navigation ergonomics problems in **Sidebar**, **Dashboard (`/dashboard`)**, and **Projects (`/projects`)** in accordance with [.agents/rules/ui-ux-standards.md](file:///home/lamah-loq/Documents/germa/forge/bedrock-forge/.agents/rules/ui-ux-standards.md), starting by cleanly stabilizing the uncommitted Batch 4 polish currently in the working tree.

**Architecture:** Preserve `React 19 + TanStack Query v5 + React Router v7 + Tailwind CSS v4 + Radix UI + Recharts` and `AGENTS.md` modular layout (`api.ts` / `hooks.ts` / `types.ts` / `components/`). Share navigation contracts from `packages/shared/src/navigation.ts` cleanly across `Sidebar.tsx`, `Header.tsx`, and `apps/api/src/modules/search/search.service.ts` (`@bedrock-forge/shared` rebuild required after editing `navigation.ts`).

**Architectural Trade-Offs (per `AGENTS.md` §1.5):**
1. **Updating `NAVIGATION_SECTIONS` in `@bedrock-forge/shared`:** Reorganizing the 20 flat sidebar entries into 4 tighter, role-ordered groups updates both the Sidebar UI and API global search grouping (`search.service.ts`). Any test asserting section labels must be checked and updated in lockstep.
2. **Reordering Dashboard & trimming redundant `EnvironmentsQuickGrid` prominence:** Moving `EnvironmentsQuickGrid` below telemetry/recent operations (and keeping `"Quick Fleet Access"` compact) makes charts and recent jobs visible near the fold instead of duplicating `/projects`. Existing `DashboardPage.spec.tsx` tests continue to render `EnvironmentsQuickGrid` without breaking its filter/cap behavior.
3. **Switching `/projects` pagination from `limit=10` to `limit=12`:** Matches `1/2/3/4` CSS grid divisors so desktop grids never leave orphan partial trailing rows; API `GET /projects` already accepts dynamic `limit`.

**Tech Stack:** TypeScript (strict, zero `any`), React 19, TanStack Query v5, Radix UI, Lucide React, Tailwind CSS v4, Recharts, Vitest + Testing Library.

---

## Execution Phases Overview

- **Phase 0 — Stabilize & Checkpoint Uncommitted Batch 4 UI Polish:** Run `@bedrock-forge/web` verification on the 34 pending modified files and create a clean local commit before starting new UI refactors.
- **Phase 1 — Sidebar & Shell Navigation Overhaul (`Sidebar.tsx`, `navigation.ts`, `Header.tsx`):** Streamline 20 overcrowded links into 4 clear operational groups, elevate `Work Queue` with a live attention badge, rename `"Notifications"` -> `"Notification Channels"`, fix route boundary active matching, refine collapsed mode dividers/active states, and remove duplicated footer chrome (already in `Header.tsx`).
- **Phase 2 — Dashboard Hierarchy & Telemetry Polish (`DashboardPage.tsx`, `EnvironmentsQuickGrid.tsx`):** Prioritize Triage & Analytics/Operations Stream above `Quick Environments`, remove `animate-ping` on static server count, make `"New Project"` open creation directly, format non-today timestamps clearly, prevent mobile BarChart X-axis label collisions, and stop showing false-positive amber `"No Drive"` warnings when Drive isn't required.
- **Phase 3 — `/projects` Consolidated Toolbar, Responsive Grid & Card Redesign (`ProjectsPage.tsx`, `ProjectsFiltersBar.tsx`, `SearchBar.tsx`, new `ProjectCard.tsx`):** Replace multi-row filter clutter with a single live-debounced toolbar + `"Reset filters"` pill + single count, move grid to `limit=12` with `md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4`, eliminate `pl-10` indentation waste, separate semantic `<Link>` card navigation from nested controls, clean 2-line environment rows without truncation collisions, and add List/Table view toggle.

---

## Phase 0: Checkpoint Current Working Tree

### Task 0.1: Verify & Commit Pending Batch 4 UI Polish Locally

**Why:** There are 34 modified files in `apps/web/src/pages/` from the prior UI polish pass. Committing them after verification ensures clean rollback/diff boundaries before Phases 1–3.

- [x] **Step 1: Verify pending working tree changes**
Run:
```bash
pnpm --filter @bedrock-forge/web lint
pnpm --filter @bedrock-forge/web test
pnpm --filter @bedrock-forge/web build
```
Expected: All 3 commands exit `0` with zero errors.

- [x] **Step 2: Commit locally (no push)**
Run `git add -A && git commit -m "chore(web): finalize batch 4 operational pages UI contrast and layout polish"`.

---

## Phase 1: Sidebar & Shell Navigation Overhaul

### Task 1.1: Streamline `NAVIGATION_PAGES` / `NAVIGATION_SECTIONS` & Fix Naming

**Why:** [navigation.ts](file:///home/lamah-loq/Documents/germa/forge/bedrock-forge/packages/shared/src/navigation.ts#L33-L181) currently lists **20 links across 5 sections**, burying daily `Work Queue` (`/problems`) at #12, forcing vertical scrolling on 768px–900px laptops, and confusingly labeling `/notifications` (channel configuration) as `"Notifications"` (even though user alerts now live at `/inbox`).

**Files to modify:**
- `packages/shared/src/navigation.ts`
- Test check: `apps/api/src/modules/search/search.service.spec.ts` & `apps/web/src/components/layout/Header.shell.spec.tsx`

**Target Structure (`4` logical groups):**
1. **`Core` (or `Overview`):** `Dashboard` (`/dashboard`), `Work Queue` (`/problems`), `Projects` (`/projects`), `Monitors` (`/monitors`), `Activity` (`/activity`)
2. **`Infrastructure`:** `Servers` (`/servers`), `Domains` (`/domains`), `Backups` (`/backups`), `Security` (`/security`), `Maintenance` (`/maintenance-windows`)
3. **`Clients & Billing`:** `Clients` (`/clients`), `Invoices` (`/invoices`), `Packages` (`/packages`), `Lighthouse` (`/lighthouse`), `Tags` (`/tags`)
4. **`System & Admin`:** `Users & Roles` (`/users`), `Audit Logs` (`/audit-logs`), `Notification Channels` (`/notifications`), `Reports` (`/reports`), `Settings` (`/settings`)

- [x] **Step 1: Inspect existing search/shell specs for navigation label expectations**
Run `grep -rnE "Billing & Admin|System Admin|Notifications|Work Queue" apps/web/src/ apps/api/src/`.

- [x] **Step 2: Update `packages/shared/src/navigation.ts` & rebuild shared package**
Rename `"/notifications"` label to `"Notification Channels"`, reorder high-frequency daily items (`Dashboard`, `Work Queue`, `Projects`, `Monitors`, `Activity`) into the primary section, and consolidate into 4 balanced groups.
Run: `pnpm --filter @bedrock-forge/shared build`.

- [x] **Step 3: Verify API & Web consumers pass**
Run:
```bash
pnpm --filter @bedrock-forge/api test -- search.service.spec.ts
pnpm --filter @bedrock-forge/web test -- Header.shell.spec.tsx
```

---

### Task 1.2: Upgrade `Sidebar.tsx` Ergonomics, Active Matching, Badges & Footer

**Why:**
1. `Sidebar.tsx:95-96` uses loose `.startsWith(to)` matching instead of segment boundaries.
2. `Sidebar.tsx:112` hides the active indicator completely in collapsed (`w-16`) mode and spans separators across the full 64px width.
3. `Sidebar.tsx:245-285` duplicates User Account & Theme Switcher that already live in `Header.tsx:501-550`, wasting ~64px of precious vertical sidebar height.
4. `Work Queue` (`/problems`) lacks a live count badge so operators must leave their workflow to know how many pending issues exist.

**Files:**
- Modify: `apps/web/src/components/layout/Sidebar.tsx`
- Create / Update Test: `apps/web/src/components/layout/Sidebar.spec.tsx`

- [x] **Step 1: Write failing tests in `apps/web/src/components/layout/Sidebar.spec.tsx`**
Verify:
- Active route boundary matching (`pathname="/projects"` activates Projects; does not falsely highlight sibling prefix routes).
- Collapsed mode (`collapsed={true}`) preserves accessible active state (`aria-current="page"`) and compact dividers (`w-6 mx-auto`).
- `Work Queue` item displays numeric pending badge when dashboard attention/failed-job count query returns `> 0`.
- Footer displays compact role/version metadata (`v__APP_VERSION__`) without duplicating the Header account/theme toggle buttons.

- [x] **Step 2: Run test to verify failure**
Run: `pnpm --filter @bedrock-forge/web test -- Sidebar.spec.tsx`

- [x] **Step 3: Implement `Sidebar.tsx` upgrades**
1. Segment-safe active route check: `const isActive = to === "/" ? location.pathname === "/" : location.pathname === to || location.pathname.startsWith(`${to}/`);` plus `aria-current={isActive ? "page" : undefined}`.
2. Collapsed mode (`w-16`): style active item with subtle `bg-primary/15 text-primary ring-1 ring-primary/30` and centered compact divider `Separator className="my-2 mx-auto w-6"`.
3. Compact vertical spacing (`py-1.5` nav items, tighter section headers `text-[11px]` -> `text-xs font-medium text-muted-foreground/75 tracking-normal` or `uppercase tracking-wider text-xs` cleanly without cramped overflow).
4. Optional collapsible secondary groups (remember state in `ui.store.ts` only for UI collapse state per `AGENTS.md`, default expanded so all links are 1-click reachable on tall screens, collapsible on smaller laptops).
5. Surface optional live issue pill on `/problems` (`Work Queue`) using lightweight cached `["dashboard-attention"]` / `["notifications", "inbox", "unread-count"]` TanStack Query subscription (zero extra polling when not mounted!).
6. Clean compact footer showing user avatar/role + version (`v{__APP_VERSION__}`) + Settings shortcut icon or clean status line without duplicate Theme button.

- [x] **Step 4: Run tests & lint**
Run: `pnpm --filter @bedrock-forge/web test -- Sidebar.spec.tsx Header.shell.spec.tsx && pnpm --filter @bedrock-forge/web lint`.

---

## Phase 2: Dashboard Hierarchy & Telemetry Polish

### Task 2.1: Reorder Dashboard Sections, Improve Direct CTAs & Remove Decorative Ping

**Why:**
1. `DashboardPage.tsx:533-538` places `EnvironmentsQuickGrid` (an 8-card grid repeating `/projects`) BEFORE `Operational Activity` charts and `Recent Operations Stream`, burying telemetry below the fold.
2. `"New Project"` CTA at `DashboardPage.tsx:385` navigates to `/projects` without opening project creation (`navigate("/projects?create=1")` is 1 click faster!).
3. `ModernStatCard` (`line 928`) renders decorative `animate-ping` on static `Managed Servers` count.
4. `Recent Operations Stream` (`line 830`) omits dates for older jobs (showing only `HH:MM`) and rows are non-clickable.
5. BarChart X-axis ticks (`line 589`) risk horizontal overlap on small mobile viewports.

**Files:**
- Modify:
  - `apps/web/src/pages/DashboardPage.tsx`
  - `apps/web/src/pages/ProjectsPage.tsx` (honor `?create=1` query param cleanly to auto-open `ProjectFormDialog`, then strip `create` param)
- Test: `apps/web/src/pages/DashboardPage.spec.tsx`

- [x] **Step 1: Add failing tests to `apps/web/src/pages/DashboardPage.spec.tsx`**
Verify:
- `Operational Activity (Last 24 Hours)` & `Recent Operations Stream` appear **before** `Active Environments` in DOM order so telemetry is prioritized above the duplicate fleet grid.
- Clicking `"New Project"` navigates to `/projects?create=1`.
- Static KPI stat card (`Managed Servers`) does NOT render `animate-ping`.
- Recent job rows format timestamps with relative day/date when not from today (and link cleanly to `/activity` or `/projects/:id` when `environment.project.id` exists).

- [x] **Step 2: Run test to verify failure**
Run: `pnpm --filter @bedrock-forge/web test -- DashboardPage.spec.tsx`

- [x] **Step 3: Implement `DashboardPage.tsx` improvements & `/projects?create=1` handling**
1. Reorder `<div className="space-y-6">` sections: `PageHeader` -> `KPI Fleet Strip` -> `Urgent Triage Band` -> `Operational Analytics & Fleet Health` -> `Recent Operations Stream` -> `EnvironmentsQuickGrid`.
2. Change `"New Project"` `onClick` to `navigate("/projects?create=1")`; in `ProjectsPage.tsx`, initialize `createOpen` from `searchParams.get("create") === "1"` (and clear param via `setSearchParams` cleanly when dialog opens/closes — no `useEffect` mirror!).
3. Remove `indicator` / `animate-ping` from static `Managed Servers` `ModernStatCard` (keep calm static green dot without `animate-ping`, reserving `pulse` only for live running jobs or active incident counts).
4. Format chart X-axis ticks compactly (`interval={0}`, `fontSize: 11`? Keep `12` with concise labels `Backups`, `Failed`, `Down`, `Sync`, `Updates` so all 5 fit comfortably on `375px` mobile without colliding!) and add clickable drill-down links on summary metrics strip (`Backups OK` -> `/backups`, `Sync Ops` -> `/activity`, `Down Incidents` -> `/monitors`).
5. Format `Recent Operations Stream` timestamps with a pure helper (`formatJobTimestamp(iso)` -> `"Today, 14:20"` or `"Dec 8, 14:20"`) and make project name clickable `<Link to={...}>`.

- [x] **Step 4: Run tests**
Run: `pnpm --filter @bedrock-forge/web test -- DashboardPage.spec.tsx`.

---

### Task 2.2: Refine `EnvironmentsQuickGrid` Signal Accuracy & Compactness

**Why:** [EnvironmentsQuickGrid.tsx:276-284](file:///home/lamah-loq/Documents/germa/forge/bedrock-forge/apps/web/src/pages/dashboard/components/EnvironmentsQuickGrid.tsx#L276-L284) displays a bright amber `AlertTriangle` `"No Drive"` badge on every environment card lacking `google_drive_folder_id`, even when environments intentionally use local/S3 storage paths — generating alert fatigue.

**Files:**
- Modify: `apps/web/src/pages/dashboard/components/EnvironmentsQuickGrid.tsx`
- Update Test: `apps/web/src/pages/DashboardPage.spec.tsx`

- [x] **Step 1: Add test assertion in `DashboardPage.spec.tsx`**
Verify environments without `google_drive_folder_id` display neutral `"Local / Unset"` (`text-muted-foreground`) rather than alarming `text-warning` icon spam, while still preserving the `"Needs Drive"` filter chip (`DashboardPage.spec.tsx:206`).

- [x] **Step 2: Update `EnvironmentsQuickGrid.tsx` badge contrast/tone & default grid cap (`8` -> `4` initially with `"Show all (N)"`)**
Wait: check `DashboardPage.spec.tsx:198-203`: existing test asserts `"Initially capped at 8 cards with Show all toggle"` (`Show all (10)` and `Project 10` hidden!). Keep `INITIAL_GRID_CAP = 8` (or update intentionally — keeping `INITIAL_GRID_CAP = 8` preserves existing tested contract cleanly while moving the section below telemetry solves fold bloat cleanly!).

- [x] **Step 3: Run tests**
Run: `pnpm --filter @bedrock-forge/web test -- DashboardPage.spec.tsx`.

---

## Phase 3: `/projects` Layout, Filters Toolbar & Card Redesign

### Task 3.1: Consolidate `ProjectsFiltersBar` Toolbar & Eliminate Duplicate Counts

**Why:** Currently [ProjectsPage.tsx:924-1022](file:///home/lamah-loq/Documents/germa/forge/bedrock-forge/apps/web/src/pages/ProjectsPage.tsx#L924-L1022), [ProjectsFiltersBar.tsx](file:///home/lamah-loq/Documents/germa/forge/bedrock-forge/apps/web/src/pages/projects/components/ProjectsFiltersBar.tsx), and [SearchBar.tsx](file:///home/lamah-loq/Documents/germa/forge/bedrock-forge/apps/web/src/components/crud/SearchBar.tsx) render:
- Constrained `max-w-md` search input + separate `"Search"` button
- `{totalCount} total projects` under the input AND `"Showing X of Y projects"` again 2 rows later
- Two separate rows of dropdown filters with fixed px widths and no `"Reset filters"` button
- Filtered zero-match empty state that shows `"Create Project"` instead of `"Reset filters"`!

**Files:**
- Modify:
  - `apps/web/src/pages/projects/components/ProjectsFiltersBar.tsx`
  - `apps/web/src/pages/ProjectsPage.tsx`
- Create Test: `apps/web/src/pages/ProjectsPage.spec.tsx`

- [x] **Step 1: Write failing tests in `apps/web/src/pages/ProjectsPage.spec.tsx`**
Verify:
- Renders a unified toolbar inside a clean bordered surface (`bg-card/60`) with single result summary (`Showing X of Y projects`), NO duplicate `"total projects"` caption.
- Typing in search input debounces (`~250ms`) and triggers filtered API request without requiring manual `"Search"` click, and offers `"Clear search"`.
- When filters/search are active (`coverage`, `client_id`, `server_id`, `status !== "exclude:archived"`, or `search`), a `"Reset filters"` button appears and clears all active filters cleanly back to defaults.
- When filtered query returns 0 projects, EmptyState says `"No projects match these filters"` with a `"Reset filters"` action rather than `"Create Project"`.
- Grid query uses `limit=12` (divisible across `1/2/3/4` columns).

- [x] **Step 2: Run test to verify failure**
Run: `pnpm --filter @bedrock-forge/web test -- ProjectsPage.spec.tsx`

- [x] **Step 3: Refactor `ProjectsFiltersBar.tsx` & `ProjectsPage.tsx` toolbar + pagination**
1. In `ProjectsFiltersBar.tsx`: render directly with `<Input type="search" />` (full responsive flex width, live debounced sync via `onSearchInputChange` + Enter immediate submit, inline clear `X` button) + flexible wrapping filter bar (`Status`, `Coverage`, `Client`, `Server`, `Saved Views`, `"Save view"`, and conditional `"Reset filters"` button + View Switcher `Grid | List`).
2. Eliminate duplicate `totalCount` display inside the toolbar; keep a single crisp results bar (`Select all on this page` + `Showing X of Y projects` + pagination indicator).
3. Update `ProjectsPage.tsx` `limit` from `10` to `12` in both `fetchProjects` and `totalPages = Math.ceil(data.total / 12)`.

- [x] **Step 4: Run tests**
Run: `pnpm --filter @bedrock-forge/web test -- ProjectsPage.spec.tsx`.

---

### Task 3.2: Extract & Redesign `ProjectCard.tsx` + Add Compact List View

**Why:** In [ProjectsPage.tsx:495-674](file:///home/lamah-loq/Documents/germa/forge/bedrock-forge/apps/web/src/pages/ProjectsPage.tsx#L495-L674):
- `xl:grid-cols-4` inside the sidebar layout crams cards down to ~220px wide on 1280px–1366px screens.
- `pl-10` indents the entire card header and body just to make room for an `absolute` checkbox (wasting space even for non-admin users).
- Each environment row crams 5 elements on a single flex line, aggressively truncating URLs (`misaha.stagi...`).
- Whole-card `<Card onClick>` with nested `<a href>` and `<Button>` hurts keyboard accessibility (`Tab` / `Enter` semantics).

**Files:**
- Create: `apps/web/src/pages/projects/components/ProjectCard.tsx`
- Create: `apps/web/src/pages/projects/components/ProjectsTableView.tsx` (optional clean `<DataTable>`-compatible compact table view for `Grid | List` toggle)
- Modify: `apps/web/src/pages/ProjectsPage.tsx`
- Update Test: `apps/web/src/pages/ProjectsPage.spec.tsx`

- [x] **Step 1: Add failing assertions to `ProjectsPage.spec.tsx`**
Verify:
- Project title renders as a semantic `<Link to="/projects/...">` (reachable & activatable via keyboard).
- Card does NOT apply `pl-10` across header/content; Admin selection checkbox sits inline cleanly in the header.
- Grid container uses `grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4` for generous card width on standard laptops.
- Switching view toggle from `Grid` to `List` renders a responsive `DataTable` / `<table` with `overflow-x-auto` showing Project, Client, Environments, Last Backup, and Actions.
- Environment row renders cleanly in 2 balanced sub-rows (Line 1: MonitorDot + readable URL + env type badge; Line 2: backup recency + quick `Backup` button).

- [x] **Step 2: Run test to verify failure**
Run: `pnpm --filter @bedrock-forge/web test -- ProjectsPage.spec.tsx`

- [x] **Step 3: Implement `ProjectCard.tsx`, `ProjectsTableView.tsx`, and wire `ProjectsPage.tsx`**
1. Extract clean `ProjectCard` component into `apps/web/src/pages/projects/components/ProjectCard.tsx` (no `any`, explicit props).
2. Inline `Checkbox` inside `<CardHeader>` only when `isAdmin` is true (`flex items-start gap-2.5`); semantic `<Link to={`/projects/${project.id}`} className="...">` on the project heading with subtle hover primary color.
3. Structured environment pills/rows inside `<CardContent>` (`rounded-lg border border-border/50 bg-muted/25 p-2.5 space-y-1.5`):
   - Top line: `MonitorDot` + clean URL link (`min-w-0 flex-1 truncate`) + `env.type` badge.
   - Bottom line: Server name (if multi-server) or Last Backup status/time + crisp `Backup now` button (`h-8 w-8`, visible cleanly without hover-only invisibility).
4. Add `Grid | List` toggle persisted in `localStorage` (`bedrock-forge:projects-view:v1` or `ui.store`), rendering `ProjectsTableView` (`DataTable`) in List mode.

- [x] **Step 4: Verify tests, rule compliance, and full build**
Run:
```bash
pnpm --filter @bedrock-forge/shared build
pnpm --filter @bedrock-forge/web lint
pnpm --filter @bedrock-forge/web test
pnpm --filter @bedrock-forge/web build
pnpm --filter @bedrock-forge/api test -- search.service.spec.ts
```
Expected: All checks pass with zero errors or skipped tests.
