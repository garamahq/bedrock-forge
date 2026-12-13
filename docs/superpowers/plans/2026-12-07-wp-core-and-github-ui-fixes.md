# WordPress Core Updates & GitHub UI Hardening Implementation Plan

> **For agentic workers:** Execute the plan task by task using the host tools. Steps use checkbox (`- [ ]`) syntax for tracking. Delegate only when requested by the user or required by applicable host instructions.

**Goal:** Fix Bedrock WordPress Core update failures and version selection (`E-naas` `env=27`), repair broken/hidden GitHub integration and catalog UIs (`Settings` + `PluginsTab`), and enable seamless one-click linking and latest-release deployment for manually uploaded plugins like `mis-booking-system` (`Misaha` `env=5`), verified live on Staging (`https://forge.staging.ly`).

**Architecture:**
1. **WP Core (`WpActions` API + Worker + `WpCoreTab`):** Pass explicit `targetVersion` and `syncLockfile` options from `WpCoreTab` → `WpActionsController`/`Service` → `WpActionsProcessor`. Execute `composer` with the site's `lsphp` binary, widen/align the core package constraint when targeting a major or pinned version, diagnose/handle `composer.json` vs `composer.lock` partial-update mismatches with snapshot rollback protection, and keep failed execution logs + inline diagnostics visible inside `WpCoreTab`.
2. **GitHub Settings & Navigation (`Settings` API + Web):** Expose a manager-safe boolean `GET /settings/github/status` endpoint, fix `SettingsPage` to honor both `/settings/:tab` and `?tab=` query params (preserving `?subtab=github`), enhance `GithubIntegration` + `IntegrationsTab` + `CustomPluginsSettings` with clear status/actions, and expose `github_repo` in `ProjectFormDialog`.
3. **GitHub Plugin Linking & Releases (`CustomPlugins` + `PluginScans` + `PluginsTab`):** Persist `latest_version` / `version_checked_at` on `CustomPlugin`, add `POST /custom-plugins/preview-release` and `owner/repo` normalization, extend `checkCustomPluginVersions` to check all catalog entries (including unlinked `Detected` manual plugins), extract `GithubCatalogCard` (visible for all environments, not just `isBedrock`), and add a `"Link GitHub"` action directly on manual plugin rows to link and deploy the latest GitHub Release.

**Tech Stack:** TypeScript, NestJS, Prisma 7 (`postgresql`), BullMQ, Zod, `class-validator`, React 18, TanStack Query, Tailwind CSS semantic tokens, Jest, Vitest, Docker Compose.

**Spec / Staging Evidence (verified `2026-12-07`):**
- Project `16` (`E-naas`), Env `27` (`http://e-naas.staging.ly`, `/home/e-naas.staging.ly/public_html`): `wp:core-check` (`48467`) returned `current_version: "6.7.1"` with updates `6.7.12` (`minor`) and `7.1.5` (`major`). `wp:core-update` (`48466`, `48468`) failed (`exit 2`) because `composer update 'roots/wordpress'` hit partial-update lockfile mismatch (`wpackagist-plugin/contact-form-7 ^6.1` vs lock `5.9.8`; `wpackagist-plugin/elementor ^4.1` vs lock `3.25.10`) and ran via system PHP without `curl`.
- Project `13` (`Alnosd`), Env `20` (`https://alnosd.org`): `wp:core-check` (`48469`) returned `current_version: "7.1.5"`, `updates: []`, confirming `7.1.5` is the current latest release in this environment.
- Project `5` (`Misaha`), Env `5` (`https://misaha.staging.ly`): `mis-booking-system` (`1.7.6`) is `manual` (`Manual Upload`); `custom_plugins` only contains `wp-secure-guard`; `app_settings` has no `GITHUB_API_TOKEN`; and `PluginsTab`'s `GitHub Token` button links to `/settings?tab=integrations&subtab=github` which `SettingsPage` ignores (rendering `Account` tab instead).

## Global Constraints

- Follow Controller → Service → Repository strictly in `apps/api`; never import `PrismaService` in controllers/services.
- All DTOs must use `class-validator` decorators; strict TypeScript (`any`, `as any`, unmotivated `@ts-ignore` forbidden).
- Never expose `GITHUB_API_TOKEN`, SSH keys, or decrypted secrets in API responses, error messages, or logs.
- Use semantic design tokens (`warning`, `success`, `destructive`, `<StatusBadge />`) instead of raw Tailwind color utilities (`amber-*`, `emerald-*`, `indigo-*`, `rose-*`).
- All lint, unit tests, and production builds (`shared`, `api`, `worker`, `web`) must pass before deploying to Staging.

## Review Focus

1. **Major Core Upgrade Pinning:** If `composer.json` pins `"roots/wordpress": "6.7.1"` or `"^6.7"` and the user picks `7.1.5`, `composer update roots/wordpress` silently stays on `6.x` unless `composer.json` constraint is updated inside snapshot protection -> pinned by `wp-actions.processor.spec.ts` (`widens roots/wordpress constraint when targetVersion exceeds current constraint and rolls back on failure`).
2. **Rollback on Post-Composer `wp core update-db` Failure:** If `composer update` succeeds but `wp core update-db` fails, `/tmp/bf_core_snap_*` must restore `composer.json`/`composer.lock` and always clean up `/tmp/bf_core_snap_*` -> pinned by `wp-actions.processor.spec.ts` (`restores composer snapshot and cleans up snapDir if wp core update-db fails`).
3. **`SettingsPage` Deep-Link Compatibility:** Navigating to `/settings?tab=integrations&subtab=github` (from `PluginsTab`) AND `/settings/integrations?subtab=github` must both activate the `Integrations` tab and preserve `subtab=github` -> pinned by `SettingsPage.spec.tsx`.
4. **Manager Role Readiness Without Secret Leakage:** Users with `ROLES.MANAGER` (non-admin) visiting `PluginsTab` must see whether a GitHub token is configured via `GET /settings/github/status` (`{ configured: boolean }`) without exposing `tokenPreview` or hitting `403`, while `PUT`/`DELETE`/`POST test` stay `ROLES.ADMIN` -> pinned by `github-settings.service.spec.ts` / `settings.controller.spec.ts`.
5. **Existing Manual Plugin Version Checks & Repo Normalization:** When linking a manual plugin like `mis-booking-system` (`Detected`, no `environment_custom_plugins` row yet) using `owner/repo` shorthand or HTTPS/SSH URL, `checkCustomPluginVersions` must still check its GitHub release tag and `CustomPluginsService` must normalize `owner/repo` cleanly without rejecting or losing the release check -> pinned by `plugin-scans.service.spec.ts` and `custom-plugins.service.spec.ts`.

---

### Task 1: Hardening WordPress Core Updates (`WpActions` + `WpCoreTab`)

**Files:**
- Modify: `apps/api/src/modules/wp-actions/dto/wp-actions.dto.ts`
- Modify: `apps/api/src/modules/wp-actions/wp-actions.controller.ts:121-127`
- Modify: `apps/api/src/modules/wp-actions/wp-actions.service.ts:98-112`
- Modify: `apps/worker/src/processors/wp-actions/wp-actions.processor.ts:135-138, 596-760`
- Modify: `apps/web/src/lib/error-explanation.tsx:171-180`
- Modify: `apps/web/src/pages/project-detail/WpCoreTab.tsx`
- Test: `apps/api/src/modules/wp-actions/wp-actions.service.spec.ts`
- Test: `apps/worker/src/processors/wp-actions/wp-actions.processor.spec.ts`
- Test: `apps/web/src/pages/project-detail/WpCoreTab.spec.tsx`

**Interfaces:**
- Produces:
  - `WpCoreUpdateDto`: `{ target_version?: string; sync_lockfile?: boolean }`
  - `WpActionsService.enqueueCoreUpdate(envId: number, dto?: WpCoreUpdateDto): Promise<{ jobExecutionId: number; bullJobId: string }>`
  - `WpCoreUpdatePayload`: `{ environmentId: number; jobExecutionId: number; targetVersion?: string; syncLockfile?: boolean }`

- [ ] **Step 1: Write failing API, Worker, and UI tests**
  - In `apps/api/src/modules/wp-actions/wp-actions.service.spec.ts`: add test verifying `enqueueCoreUpdate(27, { target_version: "7.1.5", sync_lockfile: true })` passes `targetVersion: "7.1.5"` and `syncLockfile: true` to `jobOrchestrator.enqueue`.
  - In `apps/worker/src/processors/wp-actions/wp-actions.processor.spec.ts`:
    1. `uses lsphp binary to execute composer phar when available`
    2. `widens roots/wordpress constraint when targetVersion exceeds current constraint and rolls back on failure`
    3. `detects composer partial-update lockfile mismatch and throws actionable conflict summary listing drifted packages`
    4. `includes drifted root packages when syncLockfile is true`
    5. `restores composer snapshot and cleans up snapDir if wp core update-db fails`
  - In `apps/web/src/pages/project-detail/WpCoreTab.spec.tsx`:
    1. `renders both minor and major update actions when multiple updates exist and sends target_version`
    2. `keeps failed core update error alert and execution log visible inside WpCoreTab and offers Sync Lockfile & Retry on composer mismatch`
    3. `syncs selectedEnvId when URL search param env changes`

- [ ] **Step 2: Run tests to confirm they fail**
  - Run:
    `pnpm --filter @bedrock-forge/api test -- wp-actions.service.spec`
    `pnpm --filter @bedrock-forge/worker test -- wp-actions.processor.spec`
    `pnpm --filter @bedrock-forge/web test -- WpCoreTab.spec`
  - Expected: FAIL on missing DTO fields, missing targetVersion/syncLockfile handling, and missing UI update version choices / persistent error card.

- [ ] **Step 3: Implement backend `WpCoreUpdateDto` & `WpActionsService`**
  - Add `WpCoreUpdateDto` in `apps/api/src/modules/wp-actions/dto/wp-actions.dto.ts` with `@IsOptional() @IsString() @Matches(/^\d+\.\d+(?:\.\d+)?(?:-[a-zA-Z0-9.-]+)?$/) target_version?: string` and `@IsOptional() @IsBoolean() sync_lockfile?: boolean`.
  - Update `WpActionsController.coreUpdate` (`@Body() dto?: WpCoreUpdateDto`) and `WpActionsService.enqueueCoreUpdate(envId, dto)` to enqueue `{ environmentId: envId, targetVersion: dto?.target_version, syncLockfile: dto?.sync_lockfile }`.

- [ ] **Step 4: Implement Worker Composer binary resolution, constraint widening, lockfile conflict diagnosis/sync, and rollback in `wp-actions.processor.ts`**
  - Extract a helper `resolveComposerCmd(executor, lsphpBin)` in `wp-actions.processor.ts` (matching `composer-manager.php`: resolve `command -v composer`, invoke `${shellQuote(lsphpBin)} ${shellQuote(composerBin)}` when `composer` is a PHP script/phar and `lsphpBin` exists).
  - Add pure helper `parseComposerLockMismatchPackages(output: string): Array<{ pkg: string; required: string; locked: string }>` matching `Root composer\.json requires ([^\s]+) ([^,\s]+).*?fixed to ([^\s]+) \(lock file version\)` across multiline Composer output.
  - Add pure helper `computeTargetCoreConstraint(currentConstraint: string, targetVersion: string): string | null`: if `targetVersion` is a pre-release (`-`), return `targetVersion`; if `currentConstraint` already satisfies `targetVersion` (same major/caret), return `null`; otherwise return `^${major}.${minor}` (or `>=${targetVersion}` if `0.x`).
  - Inside `processCoreUpdate`:
    - Snapshot `composer.json` and `composer.lock` into `snapDir` before modifying `composer.json` or running Composer.
    - If `targetVersion` requires updating `composerJson.require[corePkgName]`, update `composer.json` atomically before running Composer.
    - Run `composer update ${shellQuote(corePkgName)} --with-all-dependencies --no-dev --prefer-dist --optimize-autoloader 2>&1`.
    - If Composer exits non-zero and `parseComposerLockMismatchPackages(output)` is non-empty:
      - If `syncLockfile` is true, retry `composer update` including `corePkgName` + all conflicted root package names (`--with-all-dependencies --no-dev --prefer-dist --optimize-autoloader`).
      - Otherwise restore snapshot and throw `Composer lockfile mismatch blocked partial core update: <pkg (required vs locked), ...>. Align those packages or retry with sync_lockfile enabled.`
    - Wrap post-`composer update` steps (`wp core update-db`, `wp core version`) in `try/catch/finally` so `snapDir` is restored if `update-db` fails and always removed in `finally`.

- [ ] **Step 5: Upgrade `error-explanation.tsx` and `WpCoreTab.tsx`**
  - In `apps/web/src/lib/error-explanation.tsx`: add specific rules for:
    - `composer lockfile mismatch blocked partial core update` / `fixed to ... (lock file version) by a partial update`: explain why partial Composer updates reject drifted `composer.json` vs `composer.lock` constraints and tell the user they can retry with lockfile sync or align plugins.
    - GitHub clone auth errors (`could not read username` / `authentication failed` / `repository not found` during custom plugin ops): explain private repo PAT requirement with `actionLabel: "Configure GitHub Token"`, `actionHref: "/settings/integrations?subtab=github"`.
  - In `apps/web/src/pages/project-detail/WpCoreTab.tsx`:
    - Sync `selectedEnvId` whenever `searchParams.get("env")` changes to another valid environment ID.
    - Add state `lastFailedExecId` + `lastFailedError` (do NOT wipe `updateExecId` before capturing `lastFailedExecId`), and render `<InlineErrorAlert />` + collapsible `<ExecutionLogPanel />` when a core check or update fails, plus a **"Sync Lockfile & Retry Update"** button when the error matches a Composer lockfile mismatch.
    - Display buttons/options for each entry in `coreStatus.updates` (e.g., primary button for latest major/highest version `7.1.5` and secondary button for minor `6.7.12` when both exist) passing `{ target_version, sync_lockfile }`, plus a checkbox `"Also sync drifted composer.json lockfile packages if required"`.
    - On `wp:core-update` completion, invalidate `["wp-core-latest-check", selectedEnvId]` and `["plugin-scans", selectedEnvId]` and trigger a check or cleanly update cache.

- [ ] **Step 6: Verify Task 1 tests pass and commit**
  - Run:
    `pnpm --filter @bedrock-forge/api test -- wp-actions.service.spec`
    `pnpm --filter @bedrock-forge/worker test -- wp-actions.processor.spec`
    `pnpm --filter @bedrock-forge/web test -- WpCoreTab.spec`
  - Commit: `fix(wp-core): support target version, composer lockfile sync, lsphp, and inline diagnostics`

---

### Task 2: Fix GitHub Deep-Linking, Manager Token Status, Settings UI & Project Repo Input

**Files:**
- Modify: `apps/api/src/modules/settings/settings.controller.ts:180-200`
- Modify: `apps/api/src/modules/settings/services/github-settings.service.ts:24-49`
- Modify: `apps/web/src/pages/SettingsPage.tsx:43-70`
- Modify: `apps/web/src/pages/settings/integrations/IntegrationsTab.tsx`
- Modify: `apps/web/src/pages/settings/integrations/components/GithubIntegration.tsx`
- Modify: `apps/web/src/pages/settings/integrations/api.ts:62-75`
- Modify: `apps/web/src/pages/settings/integrations/hooks.ts:197-240`
- Modify: `apps/web/src/pages/settings/custom-plugins/CustomPluginsSettings.tsx`
- Modify: `apps/web/src/pages/settings/custom-plugins/components/PluginsTable.tsx`
- Modify: `apps/web/src/pages/settings/plugins/components/InstalledPluginsInventory.tsx`
- Modify: `apps/web/src/components/ui/execution-log-panel.tsx:490-513`
- Modify: `apps/web/src/pages/ProjectsPage.tsx:106-340`
- Test: `apps/api/src/modules/settings/services/github-settings.service.spec.ts`
- Test: `apps/web/src/pages/SettingsPage.spec.tsx` (create)

**Interfaces:**
- Produces:
  - `GET /api/settings/github/status` (`@Roles(ROLES.MANAGER)`) → `{ configured: boolean }`
  - `useGithubReadiness()` hook in `apps/web/src/pages/settings/integrations/hooks.ts` (uses `/settings/github/status`, safe for managers and admins)

- [ ] **Step 1: Write failing backend & frontend tests**
  - In `apps/api/src/modules/settings/services/github-settings.service.spec.ts`: test `getGithubReadiness()` returns `{ configured: true }` when DB or env token exists and `{ configured: false }` otherwise without returning `tokenPreview`.
  - Create `apps/web/src/pages/SettingsPage.spec.tsx`: test that rendering `/settings?tab=integrations&subtab=github` for an admin activates the `Integrations` tab and mounts `GithubIntegration` (`GitHub Private Repositories & Releases`), and `/settings/integrations?subtab=github` works identically.

- [ ] **Step 2: Run tests to verify they fail**
  - Run:
    `pnpm --filter @bedrock-forge/api test -- github-settings.service.spec`
    `pnpm --filter @bedrock-forge/web test -- SettingsPage.spec`
  - Expected: FAIL (`getGithubReadiness` undefined, `SettingsPage` opens `Account` tab for `?tab=integrations`).

- [ ] **Step 3: Add `GET /settings/github/status` in API**
  - Add `getGithubReadiness(): Promise<{ configured: boolean }>` in `GithubSettingsService` and expose `@Get("github/status") @Roles(ROLES.MANAGER)` in `SettingsController` (ensure it is placed BEFORE `@Get(":key")` — already inside the `// ── GitHub Personal Access Token` block).

- [ ] **Step 4: Fix `SettingsPage` query-param tab routing & upgrade `Integrations` / `Plugins` / `ProjectFormDialog` UIs**
  - In `apps/web/src/pages/SettingsPage.tsx`: resolve initial and synced tab from `useParams().tab || searchParams.get("tab")`, and when `handleTabChange` navigates to `/settings/${newTab}`, strip `tab` from query string while preserving `subtab` if staying on `integrations`. For non-admin users who land on `?tab=integrations&subtab=github`, show an explicit `<Alert>` explaining that GitHub PAT settings require an Admin account.
  - In `apps/web/src/pages/settings/integrations/IntegrationsTab.tsx`: wrap `<TabsList className="mb-4 flex-wrap h-auto">` and add icons (`Github` on `GitHub` tab trigger).
  - In `apps/web/src/pages/settings/integrations/components/GithubIntegration.tsx`: replace `window.confirm` with `<AlertDialog />`; add a **"Save & Test"** flow on token save (or run `testGithubConnection()` automatically right after save and display `@login` confirmation); add token scope instructions (`Contents: Read-only` for fine-grained or `repo` for classic).
  - In `apps/web/src/pages/settings/custom-plugins/CustomPluginsSettings.tsx` and `PluginsTable.tsx` and `InstalledPluginsInventory.tsx` and `execution-log-panel.tsx`:
    - Show a GitHub PAT readiness banner in `CustomPluginsSettings` linking to `/settings/integrations?subtab=github`.
    - Make `PluginsTable` repo column a real `<a href={...} target="_blank" rel="noopener noreferrer">` using shared `customPluginRepoHref`.
    - Replace raw Tailwind colors (`text-amber-600`, `bg-indigo-50`, `border-emerald-800`, `border-rose-800`) with semantic tokens (`text-warning`, `bg-primary/10 text-primary border-primary/20`, `border-success/40 text-success`, `border-destructive/40 text-destructive`).
  - In `apps/web/src/pages/ProjectsPage.tsx`: add optional `github_repo` (`owner/repo` or URL) field to `projectSchema` and `ProjectFormDialog` so project-level GitHub repository links can be created/edited in UI.

- [ ] **Step 5: Verify Task 2 tests pass and commit**
  - Run:
    `pnpm --filter @bedrock-forge/api test -- github-settings.service.spec`
    `pnpm --filter @bedrock-forge/web test -- SettingsPage.spec`
  - Commit: `fix(settings): honor query tab routing for GitHub integrations and improve GitHub settings UI`

---

### Task 3: End-to-End GitHub Release Linking & UX Overhaul in `PluginsTab` & `CustomPlugins` (`mis-booking-system`)

**Files:**
- Modify: `prisma/schema.prisma:730-745`
- Create: `prisma/migrations/20261207140000_add_custom_plugin_latest_version/migration.sql`
- Modify: `apps/api/src/modules/custom-plugins/dto/create-custom-plugin.dto.ts`
- Modify: `apps/api/src/modules/custom-plugins/dto/update-custom-plugin.dto.ts`
- Create: `apps/api/src/modules/custom-plugins/dto/preview-release.dto.ts`
- Modify: `apps/api/src/modules/custom-plugins/custom-plugins.controller.ts`
- Modify: `apps/api/src/modules/custom-plugins/custom-plugins.service.ts`
- Modify: `apps/api/src/modules/custom-plugins/custom-plugins.repository.ts`
- Modify: `apps/api/src/modules/custom-plugins/github.service.ts`
- Modify: `apps/api/src/modules/plugin-scans/plugin-scans.service.ts:207-236`
- Modify: `apps/api/src/modules/plugin-scans/plugin-scans.repository.ts`
- Modify: `apps/web/src/components/CustomPluginFormDialog.tsx`
- Modify: `apps/web/src/pages/project-detail/plugins/types.ts`
- Modify: `apps/web/src/pages/project-detail/plugins/api.ts`
- Modify: `apps/web/src/pages/project-detail/plugins/hooks.ts`
- Create: `apps/web/src/pages/project-detail/plugins/components/GithubCatalogCard.tsx`
- Modify: `apps/web/src/pages/project-detail/plugins/PluginsTab.tsx`
- Modify: `apps/web/src/pages/project-detail/ThemesTab.tsx:78-115`
- Test: `apps/api/src/modules/custom-plugins/custom-plugins.service.spec.ts`
- Test: `apps/api/src/modules/plugin-scans/plugin-scans.service.spec.ts`
- Create: `apps/web/src/pages/project-detail/plugins/PluginsTab.spec.tsx`

**Interfaces:**
- Produces:
  - `CustomPlugin` model fields: `latest_version?: string | null`, `version_checked_at?: Date | null`
  - `normalizeGithubRepoUrlInput(raw: string): string` (normalizes `owner/repo` and `https://github.com/owner/repo` → `https://github.com/owner/repo.git`, preserving `git@github.com:owner/repo.git`)
  - `POST /api/custom-plugins/preview-release` (`@Roles(ROLES.MANAGER)`) body `{ repo_url: string; repo_path?: string; type?: string; slug?: string }` → `{ normalized_repo_url: string; latest_version: string | null; has_token: boolean; error: string | null }`
  - `GithubCatalogCard` component in `apps/web/src/pages/project-detail/plugins/components/GithubCatalogCard.tsx`

- [ ] **Step 1: Write failing backend & frontend tests**
  - In `apps/api/src/modules/custom-plugins/custom-plugins.service.spec.ts`:
    1. `normalizes owner/repo shorthand on create and update`
    2. `previewRelease returns latest_version and token status for valid repo`
    3. `checkVersions persists latest_version on both CustomPlugin and EnvironmentCustomPlugin`
  - In `apps/api/src/modules/plugin-scans/plugin-scans.service.spec.ts`:
    1. `checkCustomPluginVersions checks all registered custom_plugins even when not yet installed in environment_custom_plugins`
  - Create `apps/web/src/pages/project-detail/plugins/PluginsTab.spec.tsx`:
    1. `renders GitHub Catalog even on non-Bedrock or unscanned environments with working /settings/integrations?subtab=github link`
    2. `shows Link GitHub action on manual plugins like mis-booking-system and opens prefilled dialog`
    3. `syncs selectedEnvId when URL ?env= changes`

- [ ] **Step 2: Run tests to verify they fail**
  - Run:
    `pnpm --filter @bedrock-forge/api test -- custom-plugins.service.spec plugin-scans.service.spec`
    `pnpm --filter @bedrock-forge/web test -- PluginsTab.spec`
  - Expected: FAIL on missing `previewRelease`, missing catalog-wide version check, and missing `Link GitHub` action / Bedrock gate removal.

- [ ] **Step 3: Add Prisma migration and backend GitHub catalog improvements**
  - Add `latest_version String?` and `version_checked_at DateTime? @db.Timestamptz()` to `CustomPlugin` in `prisma/schema.prisma`, create `prisma/migrations/20261207140000_add_custom_plugin_latest_version/migration.sql` (`ALTER TABLE "custom_plugins" ADD COLUMN "latest_version" TEXT, ADD COLUMN "version_checked_at" TIMESTAMPTZ;`), and run `pnpm db:generate`.
  - Add `normalizeGithubRepoUrlInput` in `custom-plugins` and apply in `create`, `update`, and `previewRelease`.
  - Enhance `GithubService` with `inspectRepoRelease(repoUrl, repoPath, type, slug)` returning `{ latestVersion, hasToken, status, error }` (distinguishing HTTP `401`/`403`/`404` private/missing vs no releases yet!) while keeping `getLatestTag(...)` delegating cleanly.
  - Expose `POST /custom-plugins/preview-release` (placed before `@Get(":id")`) and `CustomPluginsRepository.updateLatestVersion(id, latestVersion)`.
  - Update `PluginScansService.checkCustomPluginVersions(envId)` to load ALL `custom_plugins` via `PluginScansRepository`, update `custom_plugins.latest_version`, and upsert/update matching `environment_custom_plugins` rows (returning all checked entries so `Detected` manual plugins immediately get `latest_version`).

- [ ] **Step 4: Build `GithubCatalogCard`, upgrade `CustomPluginFormDialog`, and enhance `PluginsTab` & `ThemesTab`**
  - In `apps/web/src/components/CustomPluginFormDialog.tsx`:
    - Add **"Check Release"** button calling `POST /custom-plugins/preview-release`, displaying the resolved latest release tag or a clear warning with a direct link to `/settings/integrations?subtab=github` when authentication fails or token is missing.
    - Support `owner/repo` shorthand in the input helper text and preview normalized URL.
    - Support optional `onSaveAndInstall?: (data: CustomPluginFormData) => Promise<void>` button (`"Save & Deploy Latest Release"`) used when linking an existing manual plugin.
  - Create `apps/web/src/pages/project-detail/plugins/components/GithubCatalogCard.tsx`:
    - Show GitHub Token readiness badge (`Token Configured` / `No Token` via `useGithubReadiness()`) and working link to `/settings/integrations?subtab=github`.
    - Show `row.latestVersion ?? row.catalog.latest_version` in the Version/Update column and use clear labels: `"Install Release"` (not on disk), `"Deploy Latest Release"` (manual/detected on disk), `"Update to <tag>"` (behind latest release), or `"Re-deploy"` (up to date).
    - Add `"Check versions"` button even for `Detected` plugins and show error alerts via `InlineErrorAlert`.
  - In `apps/web/src/pages/project-detail/plugins/PluginsTab.tsx`:
    - Remove the `isBedrock` gate around `GithubCatalogCard` so GitHub plugins work on ALL WordPress environments (and before first scan).
    - Move/place a concise **GitHub Releases** quick-action strip in the top header bar (`Register GitHub Plugin`, `GitHub Token` status pill, `Check GitHub Versions`) and render `<GithubCatalogCard />` prominently without forcing the user to hunt below a long table (e.g., collapsible/filterable or directly reachable via top bar / `"GitHub"` source pill!).
    - Add a **`Link GitHub`** action button on every `manual` plugin row (when no catalog entry matches its slug) AND inside the expanded Metadata panel next to `Managed by: Manual Upload`. Clicking it opens `CustomPluginFormDialog` pre-filled with `{ name: p.name, slug: p.slug, description: p.description ?? "", repo_url: "", repo_path: ".", type: "plugin" }` and supports both `"Register Plugin"` and `"Save & Deploy Latest Release"`.
    - Sync `selectedEnvId` with `?env=` in `PluginsTab.tsx` and `ThemesTab.tsx` when `EnvironmentQuickBar` changes the active environment.

- [ ] **Step 5: Verify Task 3 tests pass and commit**
  - Run:
    `pnpm --filter @bedrock-forge/api test -- custom-plugins.service.spec plugin-scans.service.spec`
    `pnpm --filter @bedrock-forge/web test -- PluginsTab.spec`
  - Commit: `feat(github-plugins): link manual plugins to GitHub releases and overhaul GitHub UI`

---

### Task 4: Full Verification Suite, Commit Check & Staging Deployment (`https://forge.staging.ly`)

**Files:**
- Verify all modified files across `prisma`, `packages/shared`, `apps/api`, `apps/worker`, `apps/web`.

- [ ] **Step 1: Run full lint, test, and build checks across all packages**
  - Run:
    `pnpm db:generate`
    `pnpm --filter @bedrock-forge/shared build`
    `pnpm --filter @bedrock-forge/api lint && pnpm --filter @bedrock-forge/api test && pnpm --filter @bedrock-forge/api build`
    `pnpm --filter @bedrock-forge/worker lint && pnpm --filter @bedrock-forge/worker test && pnpm --filter @bedrock-forge/worker build`
    `pnpm --filter @bedrock-forge/web lint && pnpm --filter @bedrock-forge/web test && pnpm --filter @bedrock-forge/web build`
  - Expected: All suites pass with 0 errors and clean builds.

- [ ] **Step 2: Deploy to Staging (`https://forge.staging.ly`)**
  - Run: `./deploy.sh -y`
  - Expected: Builds clean tagged images, takes pre-deploy DB backup, transfers over SSH, runs `prisma migrate deploy` (`20261207140000_add_custom_plugin_latest_version`), starts healthy containers, and passes `/health` check.

- [ ] **Step 3: Smoke-test live Staging (`https://forge.staging.ly`)**
  - Verify `docker compose ps` (all 4 containers `healthy` on the new git tag), `GET https://forge.staging.ly/` (`HTTP 200`), `GET https://forge.staging.ly/health` (`{"status":"ok"}`), and verify built JS assets contain `SettingsPage`, `GithubCatalogCard`, `Link GitHub`, and `sync_lockfile` / `target_version` support.
  - Test API route registration in `forge` startup logs (`GET /api/settings/github/status`, `POST /api/custom-plugins/preview-release`, `POST /api/environments/:id/wp-actions/core/update`).
  - Report verified Staging readiness so the user can enter their GitHub PAT and link `mis-booking-system` (or share its repo slug) and test `E-naas` `env=27` WordPress Core update cleanly.
