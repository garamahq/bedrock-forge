# Bedrock Forge — UI/UX Design Rules

This document defines the mandatory visual, component, and UX rules for `@bedrock-forge/web`. All new features and UI changes must conform to these rules so the product maintains one cohesive identity ("Precision Infrastructure Console") across light and dark themes.

---

## 1. Color System & Semantic Tokens

### Token Architecture
All colors live in `apps/web/src/index.css` as HSL CSS custom properties exposed to Tailwind v4 via `@theme inline`.

- **Surfaces & Ink**
  - Light: clean cool slate background (`--background`), crisp white surfaces (`--card`, `--popover`), subtle slate borders (`--border`), high-contrast slate ink (`--foreground`).
  - Dark: deep slate-navy surfaces (`--background`, `--card`, `--popover`) with clear layer elevation steps (no near-black crushing of subtle dividers) and readable muted text (`--muted-foreground`).
- **Brand Primary (1 Accent Only):** `--primary` (Forge Cobalt) — reserved exclusively for primary actions, active navigation indicators, focus rings, and interactive highlights.
- **Semantic Status Palette (4 Hues Only):**
  - `--success`: Online, Healthy (score `>= 80`), Completed jobs, Production environment badge, Drive verified.
  - `--warning`: Expiring domains, Missing backup config, Warning health (`50–79`), Staging alerts / Degraded state.
  - `--destructive`: Down monitors, Failed jobs, Critical health (`< 50`), Critical findings, Destructive confirmations.
  - `--info`: Active/Running/Queued background jobs, Staging badge, Informational notices.
- **Chart Tokens:** `--chart-1` through `--chart-5` for multi-series Recharts visualizations.

### Hard Rules
1. **No raw Tailwind color palettes in feature code:** Do not use `bg-emerald-*`, `text-rose-*`, `bg-blue-*`, `text-purple-*`, `bg-indigo-*`, `bg-teal-*`, `bg-sky-*`, `bg-green-*`, `bg-red-*`, or `bg-amber-*` in pages or shared components when a semantic token (`primary`, `success`, `warning`, `destructive`, `info`, `muted`) applies.
2. **No rainbow KPI cards:** Dashboard and summary stat cards use a restrained neutral icon container (`bg-muted/60 text-foreground` or `bg-primary/10 text-primary`), reserving semantic color strictly for live status dots and alerting values.
3. **One indicator per state:** Use `<StatusBadge status={...} />` instead of authoring inline `border-... bg-... text-...` badge strings.

---

## 2. Typography & Numeric Precision

- **Font Pairing:** Geometric sans-serif (`Inter`, `system-ui` fallback) for UI copy; monospace (`JetBrains Mono`, `ui-monospace` fallback) strictly for hostnames, URLs, IP addresses, paths, command outputs, logs, and keyboard shortcuts (`⌘K`).
- **Tabular Numerals:** Apply `tabular-nums` to all KPI counters, uptime percentages, response latencies, durations, ports, and timestamps so values never jitter on live updates.
- **Heading Scale:**
  - Page titles use `<PageHeader />` (`text-2xl font-bold tracking-tight text-foreground`). Never use `bg-gradient-to-r ... bg-clip-text text-transparent` on headings.
  - Card titles (`CardTitle`) default to `text-sm font-semibold` (never `text-2xl`), keeping hierarchy clear between page headings, section headers, and card headers.
- **Copywriting Discipline:**
  - Active, concise labels (`Save changes`, `Run backup`, `View logs`).
  - Truthful metrics: render `—` when telemetry is unavailable/unchecked rather than fabricated defaults (e.g. never display `100%` when `avgUptime === null`).
  - Actionable empty & error states explaining what happened and what the user can do next.

---

## 3. Layout, Shell & Navigation Rules

- **Consistent Header & Breadcrumbs (`Header.tsx`):**
  - Breadcrumbs map kebab-case route segments cleanly to human-readable labels, link parent levels back to `/dashboard`, and resolve dynamic resource names where supported.
  - Top bar separates global utilities cleanly: Sidebar Toggle + Breadcrumbs on the left; WebSocket indicator / `ActionCenter`, `NotificationBell`, Command Search (`⌘K`), and compact Account Menu (name, email, role, Light/Dark switcher, Account Settings, Sign out) on the right.
- **Sidebar (`Sidebar.tsx`):**
  - Preserves role-based navigation visibility from `@bedrock-forge/shared` (`NAVIGATION_PAGES`).
  - Active item uses a crisp accent bar + `bg-primary/10 text-primary` tint without shifting layout geometry when collapsed.
  - Collapsed mode must always wrap items in `<Tooltip>` with `side="right"`.

---

## 4. Dashboard Architecture Rules

The Dashboard (`/dashboard`) is structured as an **action-first operations cockpit** in priority order:

1. **Header + Single Unified Operational Pulse:**
   - `<PageHeader />` with one truthful system status pill (`All Systems Operational` vs `N Attention Needed`) and primary/quick actions (`Quick Backup`, `New Project`).
2. **KPI Fleet Strip (4 Cards):**
   - `Active Projects`, `Managed Servers`, `Monitor Uptime`, `Domains Expiring` with truthful subtexts derived from live summary data.
3. **Urgent Triage Band (Conditional):**
   - Rendered near the top **only** when `failedJobs24h.length > 0` or `attentionItems.length > 0`. Combines retryable job failures (`FailedJobsAssistant`) and top `Priority Attention` items so operators see problems immediately without scrolling.
4. **Active Environments Fleet:**
   - Searchable and filterable (`All`, `Production`, `Staging`, `Attention / No Drive`, `Running`) with a sensible initial viewport cap + "Show all" toggle so large agencies can reach analytics cleanly.
5. **Analytics & Live Operations Stream:**
   - 24h Operations Bar Chart (token-driven) + Fleet Health Score Donut showing **all 3 tiers** (`Healthy 80+`, `Warning 50–79`, `Critical <50`) with zero-safe fallback + Recent Operations Stream featuring live progress bars and cancel actions for queued/running jobs.

---

## 5. Accessibility & Motion Floor

- All interactive controls must preserve visible `focus-visible:ring-2 focus-visible:ring-ring` focus indicators.
- Honor `@media (prefers-reduced-motion: reduce)` globally in `index.css` so ping/pulse/spin transitions respect user OS preferences.
- Keep `aria-label` attributes accurate and consistent for icon-only buttons (`Notifications`, `Search platform`, `Cancel`, `View Raw Command`).
