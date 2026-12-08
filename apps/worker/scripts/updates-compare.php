#!/usr/bin/env php
<?php
/**
 * updates-compare.php — Read-only Bedrock Core, Plugins, Themes & Composer inspector.
 *
 * Usage:
 *   php updates-compare.php --docroot=/var/www/site
 */

if (PHP_VERSION_ID < 70100) {
    fwrite(STDERR, "ERROR: PHP 7.1 or newer is required\n");
    exit(1);
}

$opts    = getopt('', ['docroot:']);
$docroot = isset($opts['docroot']) ? rtrim((string) $opts['docroot'], "/\\") : '';

if ($docroot === '' || !is_dir($docroot)) {
    fwrite(STDERR, "ERROR: Invalid or missing --docroot\n");
    exit(1);
}

// ─── Locate composer.json / composer.lock ────────────────────────────────────

$composerJsonPath = null;
foreach ([$docroot . '/composer.json', dirname($docroot) . '/composer.json'] as $candidate) {
    if (is_file($candidate)) {
        $composerJsonPath = $candidate;
        break;
    }
}

$isBedrock        = false;
$composerDir      = $composerJsonPath ? dirname($composerJsonPath) : null;
$composerData     = [];
$composerLockData = [];
$lockHash         = null;
$validation       = [
    'composer_json_found'      => $composerJsonPath !== null,
    'json_valid'               => $composerJsonPath === null,
    'json_error'               => null,
    'composer_valid'           => null,
    'lockfile_out_of_date'     => false,
    'unreachable_repositories' => [],
    'disk_drifts'              => [],
    'errors'                   => [],
    'warnings'                 => [],
];

if ($composerJsonPath !== null) {
    $rawJson = (string) @file_get_contents($composerJsonPath);
    $decoded = @json_decode($rawJson, true);
    $jsonErrCode = json_last_error();
    if ($jsonErrCode !== JSON_ERROR_NONE) {
        $jsonErrMsg = json_last_error_msg();
        $validation['json_valid']     = false;
        $validation['json_error']     = $jsonErrMsg;
        $validation['composer_valid'] = false;
        $validation['errors'][]       = "composer.json contains invalid JSON: {$jsonErrMsg}";
    } elseif (!is_array($decoded) || array_keys($decoded) === range(0, count($decoded) - 1)) {
        $validation['json_valid']     = false;
        $validation['json_error']     = 'Root JSON value must be an object';
        $validation['composer_valid'] = false;
        $validation['errors'][]       = 'composer.json root value must be a JSON object';
    } else {
        $validation['json_valid'] = true;
        $isBedrock                = true;
        $composerData             = $decoded;

        $structErrors = validateComposerStructure($decoded);
        if (!empty($structErrors)) {
            $validation['composer_valid'] = false;
            $validation['errors']         = $structErrors;
        } else {
            $cliCheck = runComposerValidateReadOnly((string) $composerDir);
            $validation['composer_valid']       = $cliCheck['valid'];
            $validation['lockfile_out_of_date'] = $cliCheck['lockfile_out_of_date'];
            $validation['errors']               = $cliCheck['errors'];
            $validation['warnings']             = $cliCheck['warnings'];
        }
    }

    $lockPath = $composerDir . '/composer.lock';
    if (is_file($lockPath)) {
        $lockDecoded = @json_decode((string) @file_get_contents($lockPath), true);
        if (is_array($lockDecoded)) {
            $composerLockData = $lockDecoded;
            if (isset($lockDecoded['content-hash']) && is_string($lockDecoded['content-hash'])) {
                $lockHash = $lockDecoded['content-hash'];
            }
        }
    }
}

// ─── Parse composer.lock packages & composer.json metadata ───────────────────

$requireMap   = is_array($composerData['require'] ?? null) ? $composerData['require'] : [];
$repositories = is_array($composerData['repositories'] ?? null) ? array_values($composerData['repositories']) : [];

$monorepoSlugs   = [];
$monorepoSources = [];
foreach (['repo-fetcher-sources', 'monorepo-sources'] as $sourceKey) {
    if (isset($composerData['extra'][$sourceKey]) && is_array($composerData['extra'][$sourceKey])) {
        $monorepoSources[$sourceKey] = $composerData['extra'][$sourceKey];
        foreach ($composerData['extra'][$sourceKey] as $source) {
            if (!is_array($source)) continue;
            $sourceUrl = (string) ($source['url'] ?? '');
            foreach ((array) ($source['require'] ?? []) as $entry) {
                if (is_string($entry) && $entry !== '') {
                    $monorepoSlugs[$entry] = $sourceUrl;
                } elseif (is_array($entry) && isset($entry['as']) && is_string($entry['as'])) {
                    $monorepoSlugs[$entry['as']] = $sourceUrl;
                }
            }
        }
    }
}

$lockedByPackage = [];
$lockedCorePkg   = null;
$lockedPluginsBySlug = [];
$lockedThemesBySlug  = [];

foreach (array_merge(
    is_array($composerLockData['packages'] ?? null) ? $composerLockData['packages'] : [],
    is_array($composerLockData['packages-dev'] ?? null) ? $composerLockData['packages-dev'] : []
) as $pkg) {
    if (!is_array($pkg) || empty($pkg['name']) || !is_string($pkg['name'])) {
        continue;
    }
    $pkgName = $pkg['name'];
    $pkgType = (string) ($pkg['type'] ?? '');
    $version = isset($pkg['version']) ? ltrim((string) $pkg['version'], 'v') : null;
    $ref     = null;
    if (isset($pkg['source']['reference']) && is_string($pkg['source']['reference'])) {
        $ref = $pkg['source']['reference'];
    } elseif (isset($pkg['dist']['reference']) && is_string($pkg['dist']['reference'])) {
        $ref = $pkg['dist']['reference'];
    }

    $info = [
        'package_name'   => $pkgName,
        'type'           => $pkgType,
        'locked_version' => $version,
        'locked_ref'     => $ref,
        'description'    => isset($pkg['description']) ? (string) $pkg['description'] : null,
    ];
    $lockedByPackage[$pkgName] = $info;

    $slug = resolvePackageSlug($pkgName, $pkg);
    $isCoreSubPkg = ($pkgName === 'roots/wordpress-no-content' || $pkgName === 'roots/wordpress-core-installer');
    if ($pkgName === 'roots/wordpress' || $pkgName === 'johnpbloch/wordpress-core') {
        $lockedCorePkg = $info;
    } elseif ($pkgType === 'wordpress-core' && !$isCoreSubPkg && $lockedCorePkg === null) {
        $lockedCorePkg = $info;
    } elseif ($pkgType === 'wordpress-plugin' || strpos($pkgName, 'wpackagist-plugin/') === 0) {
        $lockedPluginsBySlug[$slug] = $info;
    } elseif ($pkgType === 'wordpress-theme' || strpos($pkgName, 'wpackagist-theme/') === 0) {
        $lockedThemesBySlug[$slug] = $info;
    }
}

// ─── Locate WP Core, Plugins dir, Themes dir ─────────────────────────────────

$wpVersion = null;
foreach ([
    $docroot . '/wp/wp-includes/version.php',
    $docroot . '/web/wp/wp-includes/version.php',
    $docroot . '/wp-includes/version.php',
    dirname($docroot) . '/web/wp/wp-includes/version.php',
] as $verFile) {
    if (is_file($verFile)) {
        $verContent = (string) @file_get_contents($verFile);
        if (preg_match('/\$wp_version\s*=\s*[\'"]([^\'"]+)[\'"]/', $verContent, $m)) {
            $wpVersion = trim($m[1]);
        }
        break;
    }
}

$contentDir = null;
foreach ([
    $docroot . '/app',
    $docroot . '/web/app',
    $docroot . '/wp-content',
    dirname($docroot) . '/web/app',
] as $candidate) {
    if (is_dir($candidate . '/plugins') || is_dir($candidate . '/themes')) {
        $contentDir = $candidate;
        break;
    }
}

$pluginsDir = $contentDir && is_dir($contentDir . '/plugins') ? $contentDir . '/plugins' : null;
$themesDir  = $contentDir && is_dir($contentDir . '/themes') ? $contentDir . '/themes' : null;

// ─── Core Summary ────────────────────────────────────────────────────────────

$corePkgName = $lockedCorePkg['package_name'] ?? null;
if ($corePkgName === null) {
    foreach (['roots/wordpress', 'johnpbloch/wordpress-core'] as $candCore) {
        if (isset($requireMap[$candCore])) {
            $corePkgName = $candCore;
            break;
        }
    }
}

$coreManagement = ($corePkgName !== null && isset($requireMap[$corePkgName])) ? 'composer' : 'custom';
$coreInfo = [
    'package_name'   => $corePkgName,
    'management'     => $coreManagement,
    'version'        => $wpVersion ?? ($lockedCorePkg['locked_version'] ?? null),
    'constraint'     => $corePkgName && isset($requireMap[$corePkgName]) ? (string) $requireMap[$corePkgName] : null,
    'locked_version' => $lockedCorePkg['locked_version'] ?? null,
    'locked_ref'     => $lockedCorePkg['locked_ref'] ?? null,
];

// ─── Scan Plugins ────────────────────────────────────────────────────────────

$pluginsMap = [];

// Seed composer require entries for wpackagist-plugin/* and known locked plugins
foreach ($requireMap as $pkgName => $constraint) {
    if (strpos($pkgName, 'wpackagist-plugin/') === 0) {
        $slug = substr($pkgName, strlen('wpackagist-plugin/'));
        $locked = $lockedByPackage[$pkgName] ?? null;
        $pluginsMap[$slug] = [
            'slug'           => $slug,
            'name'           => $slug,
            'package_name'   => $pkgName,
            'management'     => 'composer',
            'version'        => $locked['locked_version'] ?? null,
            'constraint'     => (string) $constraint,
            'locked_version' => $locked['locked_version'] ?? null,
            'locked_ref'     => $locked['locked_ref'] ?? null,
        ];
    }
}
foreach ($lockedPluginsBySlug as $slug => $locked) {
    $pkgName = $locked['package_name'];
    if (!isset($pluginsMap[$slug])) {
        $pluginsMap[$slug] = [
            'slug'           => $slug,
            'name'           => $slug,
            'package_name'   => $pkgName,
            'management'     => isset($requireMap[$pkgName]) ? 'composer' : 'custom',
            'version'        => $locked['locked_version'],
            'constraint'     => isset($requireMap[$pkgName]) ? (string) $requireMap[$pkgName] : null,
            'locked_version' => $locked['locked_version'],
            'locked_ref'     => $locked['locked_ref'],
        ];
    }
}

if ($pluginsDir !== null) {
    foreach (scandir($pluginsDir) ?: [] as $entry) {
        if ($entry === '.' || $entry === '..') continue;
        $pluginPath = $pluginsDir . '/' . $entry;
        if (!is_dir($pluginPath)) continue;

        $candidates = [$pluginPath . '/' . $entry . '.php'];
        foreach (glob($pluginPath . '/*.php') ?: [] as $phpFile) {
            $candidates[] = $phpFile;
        }
        $headers = [];
        foreach ($candidates as $cand) {
            if (!is_file($cand)) continue;
            $head = (string) @file_get_contents($cand, false, null, 0, 8192);
            if (strpos($head, 'Plugin Name') !== false) {
                $headers = parseWpHeaders($head, ['name' => 'Plugin Name', 'version' => 'Version']);
                break;
            }
        }
        if (empty($headers['name'])) continue;

        $existing = $pluginsMap[$entry] ?? null;
        $isMonorepo = isset($monorepoSlugs[$entry]);
        $management = $existing && $existing['management'] === 'composer'
            ? 'composer'
            : ($isMonorepo ? 'monorepo' : 'custom');

        $pluginsMap[$entry] = [
            'slug'           => $entry,
            'name'           => $headers['name'],
            'package_name'   => $existing['package_name'] ?? null,
            'management'     => $management,
            'version'        => $headers['version'] ?? ($existing['locked_version'] ?? null),
            'constraint'     => $existing['constraint'] ?? null,
            'locked_version' => $existing['locked_version'] ?? null,
            'locked_ref'     => $existing['locked_ref'] ?? null,
        ];
    }
}

// ─── Scan Themes ─────────────────────────────────────────────────────────────

$themesMap = [];

foreach ($requireMap as $pkgName => $constraint) {
    if (strpos($pkgName, 'wpackagist-theme/') === 0) {
        $slug = substr($pkgName, strlen('wpackagist-theme/'));
        $locked = $lockedByPackage[$pkgName] ?? null;
        $themesMap[$slug] = [
            'slug'           => $slug,
            'name'           => $slug,
            'package_name'   => $pkgName,
            'management'     => 'composer',
            'version'        => $locked['locked_version'] ?? null,
            'constraint'     => (string) $constraint,
            'locked_version' => $locked['locked_version'] ?? null,
            'locked_ref'     => $locked['locked_ref'] ?? null,
        ];
    }
}
foreach ($lockedThemesBySlug as $slug => $locked) {
    $pkgName = $locked['package_name'];
    if (!isset($themesMap[$slug])) {
        $themesMap[$slug] = [
            'slug'           => $slug,
            'name'           => $slug,
            'package_name'   => $pkgName,
            'management'     => isset($requireMap[$pkgName]) ? 'composer' : 'custom',
            'version'        => $locked['locked_version'],
            'constraint'     => isset($requireMap[$pkgName]) ? (string) $requireMap[$pkgName] : null,
            'locked_version' => $locked['locked_version'],
            'locked_ref'     => $locked['locked_ref'],
        ];
    }
}

if ($themesDir !== null) {
    foreach (scandir($themesDir) ?: [] as $entry) {
        if ($entry === '.' || $entry === '..') continue;
        $themePath = $themesDir . '/' . $entry;
        $styleCss  = $themePath . '/style.css';
        if (!is_dir($themePath) || !is_file($styleCss)) continue;

        $head    = (string) @file_get_contents($styleCss, false, null, 0, 8192);
        $headers = parseWpHeaders($head, ['name' => 'Theme Name', 'version' => 'Version']);
        if (empty($headers['name'])) continue;

        $existing = $themesMap[$entry] ?? null;
        $isMonorepo = isset($monorepoSlugs[$entry]);
        $management = $existing && $existing['management'] === 'composer'
            ? 'composer'
            : ($isMonorepo ? 'monorepo' : 'custom');

        $themesMap[$entry] = [
            'slug'           => $entry,
            'name'           => $headers['name'],
            'package_name'   => $existing['package_name'] ?? null,
            'management'     => $management,
            'version'        => $headers['version'] ?? ($existing['locked_version'] ?? null),
            'constraint'     => $existing['constraint'] ?? null,
            'locked_version' => $existing['locked_version'] ?? null,
            'locked_ref'     => $existing['locked_ref'] ?? null,
        ];
    }
}

ksort($pluginsMap);
ksort($themesMap);

if ($isBedrock) {
    foreach ($repositories as $repo) {
        if (!is_array($repo) || empty($repo['url']) || !is_string($repo['url'])) {
            continue;
        }
        $host = parse_url($repo['url'], PHP_URL_HOST);
        if (!$host || in_array(strtolower($host), ['wpackagist.org', 'repo.packagist.org', 'packagist.org', 'github.com'], true)) {
            continue;
        }
        if (!isHostResolvable($host)) {
            $validation['unreachable_repositories'][] = $repo['url'];
            $validation['warnings'][] = "Unreachable Composer repository: {$repo['url']} (DNS lookup failed for {$host})";
        }
    }

    if (
        $wpVersion !== null &&
        !empty($lockedCorePkg['locked_version']) &&
        normalizeCompareVersion($wpVersion) !== normalizeCompareVersion((string) $lockedCorePkg['locked_version'])
    ) {
        $msg = "WordPress Core on disk ({$wpVersion}) differs from composer.lock ({$lockedCorePkg['locked_version']})";
        $validation['disk_drifts'][] = $msg;
        $validation['warnings'][]    = $msg;
    }

    $pluginDrifts = [];
    foreach ($pluginsMap as $pItem) {
        if (
            ($pItem['management'] ?? '') === 'composer' &&
            !empty($pItem['version']) &&
            !empty($pItem['locked_version']) &&
            normalizeCompareVersion((string) $pItem['version']) !== normalizeCompareVersion((string) $pItem['locked_version'])
        ) {
            $pluginDrifts[] = "{$pItem['slug']} (disk {$pItem['version']} vs lock {$pItem['locked_version']})";
        }
    }
    if (!empty($pluginDrifts)) {
        $sample = implode(', ', array_slice($pluginDrifts, 0, 3));
        $suffix = count($pluginDrifts) > 3 ? ' (+' . (count($pluginDrifts) - 3) . ' more)' : '';
        $msg = count($pluginDrifts) . " Composer plugin(s) on disk differ from composer.lock: {$sample}{$suffix}";
        $validation['disk_drifts'][] = $msg;
        $validation['warnings'][]    = $msg;
    }
}

echo json_encode([
    'is_bedrock'         => $isBedrock,
    'composer_dir'       => $composerDir,
    'content_dir'        => $contentDir,
    'wp_version'         => $wpVersion,
    'composer_lock_hash' => $lockHash,
    'core'               => $coreInfo,
    'plugins'            => array_values($pluginsMap),
    'themes'             => array_values($themesMap),
    'repositories'       => $repositories,
    'monorepo_sources'   => $monorepoSources,
    'validation'         => $validation,
], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) . "\n";

// ─── Helpers ─────────────────────────────────────────────────────────────────

function validateComposerStructure(array $data): array
{
    $errors = [];
    if (array_key_exists('require', $data) && !is_array($data['require'])) {
        $errors[] = '"require" must be an object mapping packages to version constraints.';
    }
    if (array_key_exists('require-dev', $data) && !is_array($data['require-dev'])) {
        $errors[] = '"require-dev" must be an object mapping packages to version constraints.';
    }
    if (array_key_exists('repositories', $data) && !is_array($data['repositories'])) {
        $errors[] = '"repositories" must be an array or object of repository definitions.';
    }
    if (array_key_exists('extra', $data) && !is_array($data['extra'])) {
        $errors[] = '"extra" must be a JSON object.';
    }
    return $errors;
}

function runComposerValidateReadOnly(string $composerDir): array
{
    $composerBin = trim((string) @shell_exec('command -v composer 2>/dev/null'));
    if ($composerBin === '') {
        return ['valid' => null, 'lockfile_out_of_date' => false, 'errors' => [], 'warnings' => []];
    }

    $phpBin = defined('PHP_BINARY') && PHP_BINARY ? PHP_BINARY : 'php';
    $firstBytes = @file_get_contents($composerBin, false, null, 0, 256);
    $looksLikePhp = is_string($firstBytes) && (
        substr($composerBin, -5) === '.phar' ||
        substr($firstBytes, 0, 5) === '<?php' ||
        preg_match('/^#!.*\bphp\b/i', $firstBytes) === 1
    );
    $exec = $looksLikePhp
        ? escapeshellarg($phpBin) . ' ' . escapeshellarg($composerBin)
        : escapeshellarg($composerBin);

    $cmd = 'COMPOSER_ALLOW_SUPERUSER=1 COMPOSER_NO_INTERACTION=1 ' .
        $exec . ' validate --no-check-publish --no-interaction --no-ansi --working-dir=' .
        escapeshellarg($composerDir) . ' 2>&1';

    $lines = [];
    $code = 0;
    @exec($cmd, $lines, $code);

    $cleaned = [];
    foreach ($lines as $line) {
        $trim = trim((string) $line);
        if ($trim !== '') {
            $cleaned[] = $trim;
        }
    }

    if ($code === 0) {
        return ['valid' => true, 'lockfile_out_of_date' => false, 'errors' => [], 'warnings' => []];
    }
    if ($code === 1) {
        return ['valid' => true, 'lockfile_out_of_date' => false, 'errors' => [], 'warnings' => array_slice($cleaned, 0, 5)];
    }

    $joined = implode("\n", $cleaned);
    $isLockErrorOnly = $code === 2 &&
        (stripos($joined, 'lock file errors') !== false || stripos($joined, 'lock file is not up to date') !== false) &&
        stripos($joined, 'does not match the expected JSON schema') === false &&
        stripos($joined, 'is invalid') === false &&
        stripos($joined, 'does not contain valid JSON') === false;

    if ($isLockErrorOnly) {
        return [
            'valid'                => true,
            'lockfile_out_of_date' => true,
            'errors'               => [],
            'warnings'             => array_slice($cleaned, 0, 5),
        ];
    }

    return [
        'valid'                => false,
        'lockfile_out_of_date' => false,
        'errors'               => !empty($cleaned) ? array_slice($cleaned, 0, 8) : ["composer validate exited with status {$code}"],
        'warnings'             => [],
    ];
}

function isHostResolvable(string $host): bool
{
    $host = trim($host);
    if ($host === '') return true;
    $ip = @gethostbyname($host);
    return !empty($ip) && $ip !== $host;
}

function normalizeCompareVersion(string $ver): string
{
    return ltrim(trim($ver), 'vV');
}

function resolvePackageSlug(string $pkgName, array $pkg): string
{
    if (isset($pkg['extra']['wordpress-plugin-slug']) && is_string($pkg['extra']['wordpress-plugin-slug'])) {
        return $pkg['extra']['wordpress-plugin-slug'];
    }
    if (isset($pkg['extra']['installer-name']) && is_string($pkg['extra']['installer-name'])) {
        return $pkg['extra']['installer-name'];
    }
    $parts = explode('/', $pkgName, 2);
    return count($parts) === 2 ? $parts[1] : $pkgName;
}

function parseWpHeaders(string $content, array $fieldMap): array
{
    $out = [];
    foreach ($fieldMap as $key => $headerName) {
        if (preg_match('/^[ \t\/*#@]*' . preg_quote($headerName, '/') . ':[ \t]*(.+)$/mi', $content, $m)) {
            $val = trim(preg_replace('/\s*(?:\*\/|\?>).*$/', '', $m[1]));
            if ($val !== '') {
                $out[$key] = $val;
            }
        }
    }
    return $out;
}
