#!/usr/bin/env php
<?php
/**
 * composer-updates-sync.php — Bedrock Composer updates promotion & rollback helper.
 *
 * Actions:
 *   --action=snapshot        --docroot=... --snapshot=/tmp/bf_updates_snapshot_<id>
 *   --action=restore         --docroot=... --snapshot=/tmp/bf_updates_snapshot_<id> [--skip-install=1]
 *   --action=apply-selective --docroot=... --manifest=/tmp/manifest.json
 *   --action=apply-lockfile  --docroot=... --source-json=/tmp/src_composer.json [--source-lock=/tmp/src_composer.lock]
 */

if (PHP_VERSION_ID < 70100) {
    fwrite(STDERR, "ERROR: PHP 7.1 or newer is required\n");
    exit(1);
}

$opts = getopt('', [
    'docroot:',
    'action:',
    'snapshot:',
    'manifest:',
    'source-json:',
    'source-lock:',
    'skip-install::',
]);

$docroot    = isset($opts['docroot']) ? rtrim((string) $opts['docroot'], "/\\") : '';
$action     = (string) ($opts['action'] ?? '');
$snapshot   = isset($opts['snapshot']) ? (string) $opts['snapshot'] : null;
$manifest   = isset($opts['manifest']) ? (string) $opts['manifest'] : null;
$sourceJson = isset($opts['source-json']) ? (string) $opts['source-json'] : null;
$sourceLock = isset($opts['source-lock']) ? (string) $opts['source-lock'] : null;
$skipInstall = isset($opts['skip-install']) && ($opts['skip-install'] === '1' || $opts['skip-install'] === 'true' || $opts['skip-install'] === false);

if ($docroot === '' || !is_dir($docroot)) {
    bail('Invalid or missing --docroot');
}

$validActions = ['snapshot', 'restore', 'apply-selective', 'apply-lockfile'];
if (!in_array($action, $validActions, true)) {
    bail('Missing or invalid --action. Valid: ' . implode(', ', $validActions));
}

$composerJsonPath = locateComposerJson($docroot);
if (!$composerJsonPath) {
    bail("No composer.json found for docroot: {$docroot}");
}

$projectRoot = dirname($composerJsonPath);
$lockPath    = $projectRoot . '/composer.lock';
chdir($projectRoot);

if (in_array($action, ['snapshot', 'restore'], true)) {
    if (!$snapshot || !preg_match('#^/tmp/bf_updates_snapshot_[A-Za-z0-9_-]+$#', $snapshot)) {
        bail('--snapshot must match /tmp/bf_updates_snapshot_<id>');
    }
}

// ─── Snapshot / Restore ───────────────────────────────────────────────────────

if ($action === 'snapshot') {
    if (!is_dir($snapshot) && !@mkdir($snapshot, 0700, true)) {
        bail("Cannot create snapshot dir: {$snapshot}");
    }
    @chmod($snapshot, 0700);
    @copy($composerJsonPath, $snapshot . '/composer.json');
    if (is_file($lockPath)) {
        @copy($lockPath, $snapshot . '/composer.lock');
    }
    echo json_encode(['success' => true, 'snapshot' => $snapshot, 'has_lock' => is_file($lockPath)]) . "\n";
    exit(0);
}

if ($action === 'restore') {
    $snapJson = $snapshot . '/composer.json';
    $snapLock = $snapshot . '/composer.lock';
    if (!is_file($snapJson)) {
        bail("Missing snapshot composer.json in {$snapshot}");
    }
    $meta = captureFileMeta($composerJsonPath);
    @copy($snapJson, $composerJsonPath);
    if (is_file($snapLock)) {
        @copy($snapLock, $lockPath);
        if (!$skipInstall) {
            runComposer('install --no-dev --no-interaction --prefer-dist --optimize-autoloader', null);
        }
    } else {
        if (is_file($lockPath)) {
            @unlink($lockPath);
        }
        if (!$skipInstall) {
            runComposer('update --no-dev --no-interaction --prefer-dist --optimize-autoloader', null);
        }
    }
    preserveComposerPermissions($composerJsonPath, $meta);
    echo json_encode(['success' => true, 'restored' => true, 'skipped_install' => $skipInstall]) . "\n";
    exit(0);
}

// ─── Apply Lockfile ───────────────────────────────────────────────────────────

if ($action === 'apply-lockfile') {
    if (!$sourceJson || !is_file($sourceJson)) {
        bail('--source-json must point to an existing file', 'COMPOSER_SYNC_FAILED', ['mutated' => false]);
    }
    validateComposerManifestFile($sourceJson, 'Source composer.json', false);
    validateComposerManifestFile($composerJsonPath, 'Target composer.json', true);
    if ($sourceLock && is_file($sourceLock)) {
        $parsedLock = @json_decode((string) @file_get_contents($sourceLock), true);
        if (json_last_error() !== JSON_ERROR_NONE || !is_array($parsedLock)) {
            bail('Source composer.lock is not valid JSON: ' . json_last_error_msg(), 'COMPOSER_INVALID_JSON', [
                'file' => 'composer.lock',
                'jsonError' => json_last_error_msg(),
                'mutated' => false,
            ]);
        }
    }

    $backup = backupComposerState($composerJsonPath);
    if (!@copy($sourceJson, $composerJsonPath)) {
        restoreComposerState($backup);
        bail('Failed to copy source composer.json to target', 'COMPOSER_SYNC_FAILED', ['mutated' => false]);
    }
    if ($sourceLock && is_file($sourceLock)) {
        if (!@copy($sourceLock, $lockPath)) {
            restoreComposerState($backup);
            bail('Failed to copy source composer.lock to target', 'COMPOSER_SYNC_FAILED', ['mutated' => false]);
        }
        $output = runComposer('install --no-dev --no-interaction --prefer-dist --optimize-autoloader', $backup);
    } else {
        if (is_file($lockPath)) {
            @unlink($lockPath);
        }
        $output = runComposer('update --no-dev --no-interaction --prefer-dist --optimize-autoloader', $backup);
    }

    preserveComposerPermissions($composerJsonPath, $backup['meta'] ?? null);
    echo json_encode(['success' => true, 'mode' => 'lockfile', 'output' => $output]) . "\n";
    exit(0);
}

// ─── Apply Selective ──────────────────────────────────────────────────────────

if ($action === 'apply-selective') {
    if (!$manifest || !is_file($manifest)) {
        bail('--manifest must point to an existing JSON file');
    }
    $spec = @json_decode((string) @file_get_contents($manifest), true);
    if (!is_array($spec)) {
        bail('Manifest file is not valid JSON');
    }

    validateComposerManifestFile($composerJsonPath, 'Target composer.json', true);

    $packages = is_array($spec['packages'] ?? null) ? $spec['packages'] : [];
    $monorepoSpec = is_array($spec['monorepo_sources'] ?? null) ? $spec['monorepo_sources'] : null;

    if (empty($packages) && empty($monorepoSpec['selected_slugs'])) {
        bail('Manifest contains no packages or monorepo slugs to update');
    }

    $backup = backupComposerState($composerJsonPath);
    $targetJson = @json_decode((string) $backup['json'], true);
    if (!is_array($targetJson)) {
        bail('Target composer.json is not valid JSON', 'COMPOSER_INVALID_JSON', ['file' => 'composer.json']);
    }
    if (!isset($targetJson['require']) || !is_array($targetJson['require'])) {
        $targetJson['require'] = [];
    }

    $existingRepos = is_array($targetJson['repositories'] ?? null) ? $targetJson['repositories'] : [];
    $existingRepoUrls = [];
    foreach ($existingRepos as $repo) {
        if (is_array($repo) && !empty($repo['url']) && is_string($repo['url'])) {
            $existingRepoUrls[rtrim($repo['url'], '/')] = true;
        }
    }

    if (!empty($spec['repositories']) && is_array($spec['repositories'])) {
        foreach ($spec['repositories'] as $extraRepo) {
            if (!is_array($extraRepo) || empty($extraRepo['url'])) continue;
            $repoUrl = rtrim((string) $extraRepo['url'], '/');
            if ($repoUrl !== '' && !isset($existingRepoUrls[$repoUrl])) {
                $existingRepos[] = $extraRepo;
                $existingRepoUrls[$repoUrl] = true;
            }
        }
    }

    $packagesToUpdate = [];
    foreach ($packages as $pkgName => $pkgSpec) {
        if (!is_string($pkgName) || !preg_match('/^[a-z0-9_-]+\/[a-z0-9_-]+$/', $pkgName)) {
            restoreComposerState($backup);
            bail("Invalid package name in manifest: {$pkgName}");
        }
        if (!is_array($pkgSpec) || empty($pkgSpec['constraint']) || !is_string($pkgSpec['constraint'])) {
            restoreComposerState($backup);
            bail("Missing constraint for package: {$pkgName}");
        }
        $constraint = trim($pkgSpec['constraint']);
        if (!preg_match('/^[\w.^~*|@, ><=!#\-]+$/', $constraint)) {
            restoreComposerState($backup);
            bail("Invalid constraint for {$pkgName}: {$constraint}");
        }

        $targetJson['require'][$pkgName] = $constraint;
        $packagesToUpdate[] = $pkgName;

        if (isset($pkgSpec['repository']) && is_array($pkgSpec['repository'])) {
            $repoUrl = isset($pkgSpec['repository']['url']) ? rtrim((string) $pkgSpec['repository']['url'], '/') : '';
            if ($repoUrl !== '' && !isset($existingRepoUrls[$repoUrl])) {
                $existingRepos[] = $pkgSpec['repository'];
                $existingRepoUrls[$repoUrl] = true;
            }
        }
    }
    if (!empty($existingRepos)) {
        $targetJson['repositories'] = array_values($existingRepos);
    }

    // Merge selected monorepo-sources / repo-fetcher-sources if specified
    $monorepoTouched = false;
    if ($monorepoSpec && !empty($monorepoSpec['selected_slugs']) && is_array($monorepoSpec['selected_slugs'])) {
        $selectedSet = array_flip(array_map('strval', $monorepoSpec['selected_slugs']));
        $sourceExtra = is_array($monorepoSpec['source_extra'] ?? null) ? $monorepoSpec['source_extra'] : [];
        foreach (['repo-fetcher-sources', 'monorepo-sources'] as $extraKey) {
            if (!empty($sourceExtra[$extraKey]) && is_array($sourceExtra[$extraKey])) {
                $merged = mergeMonorepoSources(
                    is_array($targetJson['extra'][$extraKey] ?? null) ? $targetJson['extra'][$extraKey] : [],
                    $sourceExtra[$extraKey],
                    $selectedSet
                );
                if ($merged !== null) {
                    if (!isset($targetJson['extra']) || !is_array($targetJson['extra'])) {
                        $targetJson['extra'] = [];
                    }
                    $targetJson['extra'][$extraKey] = $merged;
                    $monorepoTouched = true;
                }
            }
        }
    }

    $encoded = json_encode($targetJson, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    if ($encoded === false || file_put_contents($composerJsonPath, $encoded . "\n") === false) {
        restoreComposerState($backup);
        bail('Failed to write updated composer.json');
    }

    $output = '';
    $bypassedRepositories = [];
    if (!empty($packagesToUpdate)) {
        $allowBypass = true;
        foreach ($packagesToUpdate as $pkgName) {
            if (!preg_match('/^(?:roots\/(?:wordpress|wordpress-core-installer|wordpress-no-content)|johnpbloch\/wordpress-core|wpackagist-(?:plugin|theme)\/[a-z0-9_-]+)$/', $pkgName)) {
                $allowBypass = false;
                break;
            }
        }
        $escapedPkgs = implode(' ', array_map('escapeshellarg', $packagesToUpdate));
        $output = runComposer(
            "update {$escapedPkgs} --with-all-dependencies --minimal-changes --no-dev --no-interaction --prefer-dist --optimize-autoloader",
            $backup,
            $allowBypass,
            $bypassedRepositories
        );
    }

    if ($monorepoTouched && isset($targetJson['scripts']['post-update-cmd'])) {
        $output .= "\n" . runComposer('run-script post-update-cmd --no-interaction', $backup);
    }

    preserveComposerPermissions($composerJsonPath, $backup['meta'] ?? null);

    $result = [
        'success'          => true,
        'mode'             => 'selective',
        'updated_packages' => $packagesToUpdate,
        'monorepo_touched' => $monorepoTouched,
        'output'           => $output,
    ];
    if (!empty($bypassedRepositories)) {
        $result['bypassed_repositories'] = $bypassedRepositories;
    }
    echo json_encode($result) . "\n";
    exit(0);
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function locateComposerJson(string $docroot): ?string
{
    foreach ([$docroot . '/composer.json', dirname($docroot) . '/composer.json'] as $path) {
        if (is_file($path)) {
            return $path;
        }
    }
    return null;
}

function captureFileMeta(string $path): ?array
{
    $st = @stat($path);
    if (!$st) return null;
    return [
        'uid'  => $st['uid'],
        'gid'  => $st['gid'],
        'mode' => $st['mode'] & 0777,
    ];
}

function preserveComposerPermissions(string $composerJsonPath, ?array $meta): void
{
    $lockPath = dirname($composerJsonPath) . '/composer.lock';
    foreach ([$composerJsonPath, $lockPath] as $p) {
        if (!is_file($p)) continue;
        $targetMode = ($meta && ($meta['mode'] & 0044) !== 0) ? $meta['mode'] : 0644;
        @chmod($p, $targetMode);
        if ($meta) {
            @chown($p, $meta['uid']);
            @chgrp($p, $meta['gid']);
        }
    }
}

function backupComposerState(string $composerJsonPath): array
{
    $lockPath = dirname($composerJsonPath) . '/composer.lock';
    return [
        'json_path'   => $composerJsonPath,
        'json'        => (string) file_get_contents($composerJsonPath),
        'lock_path'   => $lockPath,
        'lock_exists' => is_file($lockPath),
        'lock'        => is_file($lockPath) ? (string) file_get_contents($lockPath) : null,
        'meta'        => captureFileMeta($composerJsonPath),
    ];
}

function restoreComposerState(array $backup): void
{
    @file_put_contents($backup['json_path'], $backup['json']);
    if ($backup['lock_exists']) {
        @file_put_contents($backup['lock_path'], (string) $backup['lock']);
    } elseif (is_file($backup['lock_path'])) {
        @unlink($backup['lock_path']);
    }
    preserveComposerPermissions($backup['json_path'], $backup['meta'] ?? null);
}

function isHostResolvable(string $host): bool
{
    $host = trim($host);
    if ($host === '') return true;
    $ip = @gethostbyname($host);
    return !empty($ip) && $ip !== $host;
}

function detectUnreachableComposerHost(string $output): array
{
    $collapsed = preg_replace('/\r?\n\s*/', '', $output) ?? $output;
    $spaced    = preg_replace('/\s+/', ' ', $output) ?? $output;
    $isNetErr  = false;

    foreach ([$collapsed, $spaced] as $haystack) {
        if (preg_match('/(?:curl error (?:6|7|28)|could not resolve host|http\/2\s+52[0-9]|failed to download|packages\.json.*could not be downloaded)/i', $haystack)) {
            $isNetErr = true;
            break;
        }
    }

    $failedHost = null;
    foreach ([$collapsed, $spaced] as $haystack) {
        if (preg_match('/while downloading https?:\/\/([a-zA-Z0-9.-]+)\/[^\s]*packages\.json/i', $haystack, $m)) {
            $failedHost = strtolower($m[1]);
            break;
        }
        if (preg_match('/Could not resolve host:\s*([a-zA-Z0-9.-]+)/i', $haystack, $m)) {
            $failedHost = strtolower($m[1]);
            break;
        }
    }

    return ['is_network_error' => $isNetErr, 'host' => $failedHost];
}

function composerExecutable(): string
{
    $composerPath = trim((string) shell_exec('command -v composer 2>/dev/null'));
    if ($composerPath === '') {
        return 'composer';
    }
    $firstBytes = is_readable($composerPath) ? (string) file_get_contents($composerPath, false, null, 0, 256) : '';
    $looksLikePhp =
        substr($composerPath, -5) === '.phar' ||
        substr($firstBytes, 0, 5) === '<?php' ||
        preg_match('/^#!.*\bphp\b/i', $firstBytes) === 1;
    if ($looksLikePhp) {
        $phpBin = defined('PHP_BINARY') && PHP_BINARY ? PHP_BINARY : 'php';
        return escapeshellarg($phpBin) . ' ' . escapeshellarg($composerPath);
    }
    return escapeshellarg($composerPath);
}

function runComposer(string $args, ?array $backup, bool $allowUnreachableBypass = false, array &$bypassedOut = []): string
{
    $cmd = 'COMPOSER_ALLOW_SUPERUSER=1 COMPOSER_NO_INTERACTION=1 GIT_CONFIG_PARAMETERS="\'safe.directory=*\'" GIT_DISCOVERY_ACROSS_FILESYSTEM=1 ' . composerExecutable() . ' ' . $args . ' 2>&1';
    $lines = [];
    $code  = 0;
    exec($cmd, $lines, $code);
    $output = implode("\n", $lines);

    $netInfo = $code !== 0 ? detectUnreachableComposerHost($output) : ['is_network_error' => false, 'host' => null];
    $failedHost = $netInfo['host'];

    if ($code !== 0 && $allowUnreachableBypass && $netInfo['is_network_error']) {
        $composerJsonFile = locateComposerJson(getcwd() ?: '');
        if ($composerJsonFile && is_file($composerJsonFile)) {
            $parsed = @json_decode((string) @file_get_contents($composerJsonFile), true);
            if (is_array($parsed) && !empty($parsed['repositories']) && is_array($parsed['repositories'])) {
                $origRepos     = $parsed['repositories'];
                $filteredRepos = [];
                $removedHosts  = [];

                foreach ($origRepos as $repoKey => $repoVal) {
                    $repoUrl = is_array($repoVal) ? (string) ($repoVal['url'] ?? '') : '';
                    $host    = $repoUrl !== '' ? strtolower((string) parse_url($repoUrl, PHP_URL_HOST)) : '';
                    $isStd   = in_array($host, ['wpackagist.org', 'repo.packagist.org', 'packagist.org', 'github.com'], true);

                    if ($failedHost !== null && $host !== '' && !$isStd && $host === $failedHost) {
                        $removedHosts[] = $host;
                        continue;
                    }
                    if ($failedHost === null && $host !== '' && !$isStd && !isHostResolvable($host)) {
                        $removedHosts[] = $host;
                        continue;
                    }
                    $filteredRepos[$repoKey] = $repoVal;
                }

                if (!empty($removedHosts)) {
                    $parsed['repositories'] = array_values($filteredRepos);
                    @file_put_contents($composerJsonFile, json_encode($parsed, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) . "\n");

                    $retryLines = [];
                    $retryCode  = 0;
                    exec($cmd, $retryLines, $retryCode);
                    $retryOutput = implode("\n", $retryLines);

                    $currJson = @json_decode((string) @file_get_contents($composerJsonFile), true);
                    if (is_array($currJson)) {
                        $currJson['repositories'] = $origRepos;
                        @file_put_contents($composerJsonFile, json_encode($currJson, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) . "\n");
                    }

                    if ($retryCode === 0) {
                        $bypassedOut = array_values(array_unique($removedHosts));
                        $bypassList  = implode(', ', $bypassedOut);
                        return $retryOutput . "\n[Bedrock Forge Notice] Unreachable repository ({$bypassList}) was temporarily bypassed during update.";
                    }
                }
            }
        }
    }

    if ($code !== 0) {
        $mutated = preg_match('/Package operations:\s*[1-9]|Writing lock file|Upgrading |Installing |Removing /i', $output) === 1;
        if ($backup !== null) {
            restoreComposerState($backup);
        }
        $details = ['mutated' => $mutated];
        if ($failedHost !== null) {
            $details['host'] = $failedHost;
        }
        $errorCode = $netInfo['is_network_error'] ? 'COMPOSER_REPO_UNREACHABLE' : 'COMPOSER_SYNC_FAILED';
        bail("Composer failed (exit {$code}): {$output}", $errorCode, $details);
    }
    return $output;
}

function mergeMonorepoSources(array $targetSources, array $sourceSources, array $selectedSet): ?array
{
    $changed = false;
    $byUrl   = [];
    foreach ($targetSources as $idx => $src) {
        if (is_array($src) && !empty($src['url'])) {
            $byUrl[(string) $src['url']] = $idx;
        }
    }

    foreach ($sourceSources as $src) {
        if (!is_array($src) || empty($src['url'])) continue;
        $matchingItems = [];
        foreach ((array) ($src['require'] ?? []) as $item) {
            $slug = is_string($item) ? $item : (is_array($item) && isset($item['as']) ? (string) $item['as'] : '');
            if ($slug !== '' && isset($selectedSet[$slug])) {
                $matchingItems[] = $item;
            }
        }
        if (empty($matchingItems)) continue;

        $changed = true;
        $url = (string) $src['url'];
        if (!isset($byUrl[$url])) {
            $newEntry = $src;
            $newEntry['require'] = $matchingItems;
            $targetSources[] = $newEntry;
            $byUrl[$url] = count($targetSources) - 1;
        } else {
            $idx = $byUrl[$url];
            $existingReqs = is_array($targetSources[$idx]['require'] ?? null) ? $targetSources[$idx]['require'] : [];
            $existingSlugMap = [];
            foreach ($existingReqs as $eIdx => $eItem) {
                $eSlug = is_string($eItem) ? $eItem : (is_array($eItem) && isset($eItem['as']) ? (string) $eItem['as'] : '');
                if ($eSlug !== '') $existingSlugMap[$eSlug] = $eIdx;
            }
            foreach ($matchingItems as $mItem) {
                $mSlug = is_string($mItem) ? $mItem : (string) $mItem['as'];
                if (isset($existingSlugMap[$mSlug])) {
                    $existingReqs[$existingSlugMap[$mSlug]] = $mItem;
                } else {
                    $existingReqs[] = $mItem;
                }
            }
            $targetSources[$idx]['require'] = array_values($existingReqs);
        }
    }

    return $changed ? array_values($targetSources) : null;
}

function validateComposerManifestFile(string $manifestPath, string $label, bool $runCliValidate): array
{
    $raw = @file_get_contents($manifestPath);
    if ($raw === false) {
        bail("Cannot read {$label}", 'COMPOSER_VALIDATE_FAILED', ['file' => basename($manifestPath)]);
    }
    $decoded = @json_decode($raw, true);
    if (json_last_error() !== JSON_ERROR_NONE) {
        $err = json_last_error_msg();
        bail("{$label} contains invalid JSON: {$err}", 'COMPOSER_INVALID_JSON', [
            'file'      => basename($manifestPath),
            'jsonError' => $err,
        ]);
    }
    if (!is_array($decoded) || (count($decoded) > 0 && array_keys($decoded) === range(0, count($decoded) - 1))) {
        bail("{$label} root JSON value must be an object", 'COMPOSER_INVALID_JSON', [
            'file'      => basename($manifestPath),
            'jsonError' => 'Root JSON value must be an object',
        ]);
    }
    $structErrors = [];
    if (array_key_exists('require', $decoded) && !is_array($decoded['require'])) {
        $structErrors[] = '"require" must be an object mapping packages to version constraints.';
    }
    if (array_key_exists('require-dev', $decoded) && !is_array($decoded['require-dev'])) {
        $structErrors[] = '"require-dev" must be an object mapping packages to version constraints.';
    }
    if (array_key_exists('repositories', $decoded) && !is_array($decoded['repositories'])) {
        $structErrors[] = '"repositories" must be an array or object of repository definitions.';
    }
    if (array_key_exists('extra', $decoded) && !is_array($decoded['extra'])) {
        $structErrors[] = '"extra" must be a JSON object.';
    }
    if (!empty($structErrors)) {
        bail("{$label} failed schema validation: " . implode('; ', $structErrors), 'COMPOSER_VALIDATE_FAILED', [
            'file'   => basename($manifestPath),
            'errors' => $structErrors,
        ]);
    }

    if ($runCliValidate && trim((string) @shell_exec('command -v composer 2>/dev/null')) !== '') {
        $cmd = 'COMPOSER_ALLOW_SUPERUSER=1 COMPOSER_NO_INTERACTION=1 ' . composerExecutable() .
            ' validate --no-check-publish --no-interaction --no-ansi --working-dir=' .
            escapeshellarg(dirname($manifestPath)) . ' 2>&1';
        $lines = [];
        $code  = 0;
        @exec($cmd, $lines, $code);
        if ($code >= 2) {
            $summaryLines = array_values(array_filter(array_map('trim', $lines), static fn ($l) => $l !== ''));
            $joined = implode("\n", $summaryLines);
            $isLockErrorOnly = $code === 2 &&
                (stripos($joined, 'lock file errors') !== false || stripos($joined, 'lock file is not up to date') !== false) &&
                stripos($joined, 'does not match the expected JSON schema') === false &&
                stripos($joined, 'is invalid') === false &&
                stripos($joined, 'does not contain valid JSON') === false;

            if (!$isLockErrorOnly) {
                $summary = !empty($summaryLines) ? implode(' | ', array_slice($summaryLines, 0, 5)) : "exit {$code}";
                bail("{$label} failed composer validate: {$summary}", 'COMPOSER_VALIDATE_FAILED', [
                    'file'    => basename($manifestPath),
                    'errors'  => array_slice($summaryLines, 0, 8),
                    'mutated' => false,
                ]);
            }
        }
    }

    return $decoded;
}

function bail(string $message, string $code = 'COMPOSER_SYNC_FAILED', array $details = []): void
{
    $payload = [
        'success' => false,
        'code'    => $code,
        'error'   => $message,
    ];
    if (array_key_exists('mutated', $details)) {
        $payload['mutated'] = $details['mutated'];
    }
    if (array_key_exists('host', $details)) {
        $payload['host'] = $details['host'];
    }
    if (!empty($details)) {
        $payload['details'] = $details;
    }
    echo json_encode($payload) . "\n";
    fwrite(STDERR, "ERROR: {$message}\n");
    exit(1);
}
