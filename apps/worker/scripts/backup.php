#!/usr/bin/env php
<?php
/**
 * backup.php — Bedrock Forge remote backup script
 * Usage: php backup.php --docroot=/var/www/site --type=full|database|files [--output=/tmp/backup.tar.gz] [--staging-dir=/tmp]
 * Outputs JSON: {"filename":"/path/to/file","size":12345,"archive_verified":true,"consistent":true,"warnings":{"benign_files":[],"critical_files":[]}}
 */

// PHP 7.0+ required (null coalescing operator, scalar type hints, return types)
if (PHP_VERSION_ID < 70000) {
    fwrite(STDERR, "ERROR: PHP 7.0 or newer is required (this server runs PHP " . PHP_VERSION . ")\n");
    exit(1);
}

error_reporting(E_ALL);
@ini_set('display_errors', 'stderr');
@ini_set('log_errors', '1');
set_time_limit(0);

// Keep STDOUT clean for machine-parsed JSON output by forwarding any PHP warnings/notices to STDERR.
set_error_handler(static function (int $severity, string $message, string $file, int $line): bool {
    if (!(error_reporting() & $severity)) {
        return false;
    }
    fwrite(STDERR, "[PHP notice/warning] {$message} in {$file}:{$line}\n");
    return true;
});

$opts = getopt('', [
    'docroot:',
    'type:',
    'output:',
    'staging-dir:',
    'restore',
    'cross-env',
    'file:',
    'db-name:',
    'db-user:',
    'db-pass:',
    'db-host:',
    'site-url:',
    'mycnf:',
]);

$runToken = date('Ymd_His') . '_' . bin2hex(random_bytes(8));

/**
 * Execute a shell command with streaming output / progress reporting on STDERR.
 * Emits progress lines to STDERR only when real forward progress occurs
 * (subcommand output, watched output file growth, or stdin SQL bytes consumed)
 * so SSH activity timeouts stay alive during legitimate slow operations while
 * genuinely hung commands still trigger idle timeout detection.
 *
 * @return array{code: int, output: string[]}
 */
function runTrackedCommand(
    string $cmd,
    ?string $watchFile = null,
    ?string $stdinFile = null,
    string $label = 'command'
): array {
    $descriptors = [
        0 => $stdinFile !== null ? ['pipe', 'r'] : ['file', '/dev/null', 'r'],
        1 => ['pipe', 'w'],
        2 => ['pipe', 'w'],
    ];

    $proc = @proc_open($cmd, $descriptors, $pipes);
    if (!is_resource($proc)) {
        return ['code' => 1, 'output' => ["Failed to start process: {$label}"]];
    }

    $stdinHandle = null;
    $stdinSize   = 0;
    $stdinSent   = 0;
    if ($stdinFile !== null) {
        $stdinHandle = @fopen($stdinFile, 'rb');
        if ($stdinHandle === false) {
            @fclose($pipes[0]);
            @fclose($pipes[1]);
            @fclose($pipes[2]);
            @proc_terminate($proc);
            @proc_close($proc);
            return ['code' => 1, 'output' => ["Failed to open stdin input file: {$stdinFile}"]];
        }
        $stdinSize = (int)(@filesize($stdinFile) ?: 0);
        stream_set_blocking($pipes[0], false);
    }

    stream_set_blocking($pipes[1], false);
    stream_set_blocking($pipes[2], false);

    $tailLines       = [];
    $pendingStdinBuf = '';
    $lastWatchSize   = -1;
    $lastReportAt    = time();
    $startTime       = $lastReportAt;
    $lastReportedPct = -1;

    $appendLines = static function (string $chunk) use (&$tailLines): void {
        foreach (preg_split('/\r\n|\r|\n/', $chunk) ?: [] as $line) {
            $trimmed = trim($line);
            if ($trimmed === '') {
                continue;
            }
            $tailLines[] = $trimmed;
            if (count($tailLines) > 200) {
                array_shift($tailLines);
            }
        }
    };

    $outOpen = true;
    $errOpen = true;

    while ($outOpen || $errOpen) {
        $read   = [];
        $write  = [];
        $except = null;

        if ($outOpen) $read[] = $pipes[1];
        if ($errOpen) $read[] = $pipes[2];
        if ($stdinHandle !== null && isset($pipes[0])) $write[] = $pipes[0];

        $ready = @stream_select($read, $write, $except, 5, 0);
        if ($ready === false) {
            usleep(100000);
        }

        $now = time();
        $sawProgress = false;

        foreach ($read as $r) {
            $chunk = @fread($r, 8192);
            if ($chunk === '' || $chunk === false) {
                if (@feof($r)) {
                    if ($r === $pipes[1]) {
                        $outOpen = false;
                        @fclose($pipes[1]);
                    } else {
                        $errOpen = false;
                        @fclose($pipes[2]);
                    }
                }
            } else {
                $appendLines($chunk);
                $sawProgress = true;
                // Forward GNU tar checkpoint lines immediately to STDERR
                if (strpos($chunk, '[progress]') !== false) {
                    fwrite(STDERR, $chunk . (substr($chunk, -1) === "\n" ? '' : "\n"));
                    $lastReportAt = $now;
                    $sawProgress = false;
                }
            }
        }

        if (!empty($write) && $stdinHandle !== null && isset($pipes[0])) {
            if ($pendingStdinBuf === '' && !feof($stdinHandle)) {
                $readData = fread($stdinHandle, 262144);
                $pendingStdinBuf = ($readData === false) ? '' : $readData;
            }
            if ($pendingStdinBuf !== '') {
                $written = @fwrite($pipes[0], $pendingStdinBuf);
                if ($written !== false && $written > 0) {
                    $stdinSent += $written;
                    $pendingStdinBuf = substr($pendingStdinBuf, $written);
                    $sawProgress = true;
                }
            }
            if ($pendingStdinBuf === '' && feof($stdinHandle)) {
                @fclose($stdinHandle);
                $stdinHandle = null;
                @fclose($pipes[0]);
                unset($pipes[0]);
            }
        }

        if ($watchFile !== null && file_exists($watchFile)) {
            clearstatcache(true, $watchFile);
            $curSize = (int)(@filesize($watchFile) ?: 0);
            if ($curSize > $lastWatchSize) {
                $lastWatchSize = $curSize;
                $sawProgress = true;
            }
        }

        if ($sawProgress && ($now - $lastReportAt) >= 15) {
            $elapsed = $now - $startTime;
            if ($stdinFile !== null && $stdinSize > 0) {
                $pct = (int)floor(($stdinSent / $stdinSize) * 100);
                if ($pct > $lastReportedPct || ($now - $lastReportAt) >= 30) {
                    $lastReportedPct = $pct;
                    $sentMb = round($stdinSent / 1048576, 1);
                    $totMb  = round($stdinSize / 1048576, 1);
                    fwrite(STDERR, "[progress] {$label}: {$sentMb}/{$totMb} MB ({$pct}%, {$elapsed}s)\n");
                    $lastReportAt = $now;
                }
            } elseif ($watchFile !== null && $lastWatchSize >= 0) {
                $mb = round($lastWatchSize / 1048576, 1);
                fwrite(STDERR, "[progress] {$label}: {$mb} MB written ({$elapsed}s)\n");
                $lastReportAt = $now;
            } else {
                fwrite(STDERR, "[progress] {$label} active ({$elapsed}s)\n");
                $lastReportAt = $now;
            }
        }
    }

    if ($stdinHandle !== null) {
        @fclose($stdinHandle);
    }
    if (isset($pipes[0]) && is_resource($pipes[0])) {
        @fclose($pipes[0]);
    }

    $exitCode = proc_close($proc);
    return ['code' => $exitCode, 'output' => $tailLines];
}

function tarSupportsCheckpoint(): bool {
    static $supported = null;
    if ($supported === null) {
        $ver = @shell_exec('tar --version 2>/dev/null') ?? '';
        $supported = stripos($ver, 'GNU tar') !== false;
    }
    return $supported;
}

$docroot = $opts['docroot'] ?? null;
$type    = $opts['type'] ?? 'full';
$hasExplicitOutput = !empty($opts['output']) && is_string($opts['output']);
$output  = $hasExplicitOutput
    ? $opts['output']
    : rtrim(sys_get_temp_dir(), '/') . '/forge_backup_' . $runToken . '.tar.gz';

$stagingBase = (!empty($opts['staging-dir']) && is_string($opts['staging-dir']))
    ? rtrim($opts['staging-dir'], '/')
    : rtrim(sys_get_temp_dir(), '/');
if ($stagingBase === '' || $stagingBase[0] !== '/') {
    fwrite(STDERR, "ERROR: --staging-dir must be an absolute path\n");
    exit(1);
}
if (!is_dir($stagingBase) && !@mkdir($stagingBase, 0700, true)) {
    fwrite(STDERR, "ERROR: Unable to create staging directory: {$stagingBase}\n");
    exit(1);
}

$runStageDir = $stagingBase . '/forge_stage_' . $runToken;
if (!@mkdir($runStageDir, 0700, true)) {
    fwrite(STDERR, "ERROR: Unable to create private run staging directory: {$runStageDir}\n");
    exit(1);
}
@chmod($runStageDir, 0700);

$forgeCleanupState = [
    'stageDir' => $runStageDir,
    'mycnf' => null,
    'runCacheRoot' => null,
    'output' => $hasExplicitOutput ? $output : null,
    'succeeded' => false,
];

register_shutdown_function(static function () use (&$forgeCleanupState): void {
    if (!empty($forgeCleanupState['mycnf']) && file_exists($forgeCleanupState['mycnf'])) {
        @unlink($forgeCleanupState['mycnf']);
    }
    if (!empty($forgeCleanupState['stageDir']) && is_dir($forgeCleanupState['stageDir'])) {
        exec('rm -rf ' . escapeshellarg($forgeCleanupState['stageDir']) . ' 2>/dev/null || true');
    }
    if (!$forgeCleanupState['succeeded']) {
        if (!empty($forgeCleanupState['runCacheRoot']) && is_dir($forgeCleanupState['runCacheRoot'])) {
            exec('rm -rf ' . escapeshellarg($forgeCleanupState['runCacheRoot']) . ' 2>/dev/null || true');
        }
        if (!empty($forgeCleanupState['output']) && file_exists($forgeCleanupState['output'])) {
            @unlink($forgeCleanupState['output']);
        }
    }
});

$restore    = isset($opts['restore']);
$isCrossEnv = isset($opts['cross-env']);
$file       = $opts['file'] ?? null;
// Stored credential overrides — used as fallback when on-disk parsing fails
$cliDbName = $opts['db-name'] ?? null;
$cliDbUser = $opts['db-user'] ?? null;
// db-pass is read from the FORGE_DB_PASS environment variable (set by the worker
// as a shell env var prefix, not as argv) to prevent exposure in `ps aux` output.
// Fall back to --db-pass CLI arg for backward compatibility only.
$cliDbPass = (getenv('FORGE_DB_PASS') !== false ? getenv('FORGE_DB_PASS') : null) ?? ($opts['db-pass'] ?? null);
$cliDbHost = $opts['db-host'] ?? null;
$cliSiteUrl = $opts['site-url'] ?? null;

// Parse mycnf override if supplied to avoid command-line argument exposure
// Avoid parse_ini_file() which chokes on passwords containing reserved characters (!, #, ;)
$mycnf = $opts['mycnf'] ?? null;
if ($mycnf && file_exists($mycnf)) {
    $lines = file($mycnf, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [];
    foreach ($lines as $line) {
        $line = trim($line);
        if ($line === '' || $line[0] === '#' || $line[0] === ';' || $line[0] === '[') continue;
        if (strpos($line, '=') !== false) {
            [$k, $v] = explode('=', $line, 2);
            $k = trim($k);
            $v = trim($v);
            if (strlen($v) >= 2 && $v[0] === '"' && $v[strlen($v) - 1] === '"') {
                $v = strtr(substr($v, 1, -1), ['\\"' => '"', '\\\\' => '\\']);
            } elseif (strlen($v) >= 2 && $v[0] === "'" && $v[strlen($v) - 1] === "'") {
                $v = substr($v, 1, -1);
            }
            if ($k === 'user' && $v !== '') $cliDbUser = $v;
            if ($k === 'password' && $v !== '') $cliDbPass = $v;
            if ($k === 'host' && $v !== '') $cliDbHost = $v;
            if ($k === 'database' && $v !== '') $cliDbName = $v;
        }
    }
}

$docrootTrimmed = is_string($docroot) ? rtrim($docroot, '/') : '';
$isSymlinkDocroot = false;
$resolvedDocroot = $docrootTrimmed;
$logicalBasename = '';
$physicalBasename = '';

if (!$restore) {
    if (!$docrootTrimmed || $docrootTrimmed[0] !== '/') {
        fwrite(STDERR, "ERROR: Invalid or missing --docroot\n");
        exit(1);
    }
    if (is_link($docrootTrimmed)) {
        $real = realpath($docrootTrimmed);
        if ($real === false || !is_dir($real)) {
            fwrite(STDERR, "ERROR: --docroot is a broken symlink ({$docrootTrimmed})\n");
            exit(1);
        }
        $isSymlinkDocroot = true;
        $resolvedDocroot = $real;
    } elseif (!is_dir($docrootTrimmed)) {
        fwrite(STDERR, "ERROR: Invalid or missing --docroot (directory does not exist)\n");
        exit(1);
    } else {
        $resolvedDocroot = realpath($docrootTrimmed) ?: $docrootTrimmed;
    }
    $logicalBasename = basename($docrootTrimmed);
    $physicalBasename = basename($resolvedDocroot);
} else {
    if (!$docroot || !is_string($docroot) || strlen(trim($docroot)) < 2 || $docroot[0] !== '/') {
        fwrite(STDERR, "ERROR: Invalid or missing --docroot (must be an absolute path)\n");
        exit(1);
    }
    $extractTo = dirname($docrootTrimmed);
    if (!is_dir($extractTo)) {
        @mkdir($extractTo, 0755, true);
    }
    if (!is_dir($extractTo)) {
        fwrite(STDERR, "ERROR: Parent directory {$extractTo} does not exist and could not be created\n");
        exit(1);
    }
}

/**
 * Parse WordPress DB_HOST (hostname, host:port, localhost:/path/to/sock, :/path/to/sock, [ipv6]:port, ipv6)
 * into separate MySQL client host, port, and socket parameters.
 */
function parseDbHostForMysql(string $rawHost, ?string $rawPort = null): array {
    $trimmed = trim($rawHost);
    if ($trimmed === '') {
        throw new RuntimeException('DB_HOST cannot be empty');
    }

    $host = $trimmed;
    $port = ($rawPort !== null && $rawPort !== '' && ctype_digit((string)$rawPort)) ? (int)$rawPort : null;
    $socket = null;

    if ($trimmed[0] === '[') {
        if (!preg_match('/^\[([^\]]+)\](?::(\d+))?$/', $trimmed, $m)) {
            throw new RuntimeException("Invalid IPv6 DB_HOST format: {$trimmed}");
        }
        $host = $m[1];
        if (!empty($m[2])) {
            $port = (int)$m[2];
        }
    } elseif (substr_count($trimmed, ':') === 1) {
        [$h, $rest] = explode(':', $trimmed, 2);
        if ($rest !== '' && $rest[0] === '/') {
            $host = $h !== '' ? $h : 'localhost';
            $socket = $rest;
        } elseif ($rest !== '' && ctype_digit($rest)) {
            $host = $h !== '' ? $h : '127.0.0.1';
            $port = (int)$rest;
        } else {
            throw new RuntimeException("Unsupported DB_HOST port/socket syntax: {$trimmed}");
        }
    } elseif ($trimmed[0] === '/') {
        $host = 'localhost';
        $socket = $trimmed;
    }

    return ['host' => $host, 'port' => $port, 'socket' => $socket];
}

function quoteMyCnfScalar(string $raw): string {
    $clean = str_replace(["\r", "\n"], '', $raw);
    if (!preg_match('/[#;"\'\\\\\\s]/', $clean)) {
        return $clean;
    }
    return '"' . str_replace(['\\', '"'], ['\\\\', '\\"'], $clean) . '"';
}

function buildMyCnfContent(string $user, string $password, string $rawHost, ?string $rawPort = null, ?string $database = null): array {
    $parsed = parseDbHostForMysql($rawHost, $rawPort);
    $lines = [
        '[client]',
        'user=' . quoteMyCnfScalar($user),
        'password=' . quoteMyCnfScalar($password),
        'host=' . quoteMyCnfScalar($parsed['host']),
    ];
    if ($parsed['port'] !== null && $parsed['port'] > 0) {
        $lines[] = 'port=' . $parsed['port'];
    }
    if ($parsed['socket'] !== null) {
        $lines[] = 'socket=' . quoteMyCnfScalar($parsed['socket']);
    }
    if ($database !== null && $database !== '') {
        $lines[] = 'database=' . quoteMyCnfScalar($database);
    }
    return ['content' => implode("\n", $lines) . "\n", 'portArg' => ''];
}

function formatMysqlPacketHint(string $outputText, string $stage): string {
    if (stripos($outputText, 'max_allowed_packet') !== false || stripos($outputText, 'Got a packet bigger than') !== false) {
        return " [Hint: {$stage} exceeded MySQL max_allowed_packet — increase max_allowed_packet on the MySQL server/client]";
    }
    if (stripos($outputText, 'MySQL server has gone away') !== false || stripos($outputText, 'Error 2006') !== false) {
        return " [Hint: {$stage} lost connection (MySQL server has gone away) — check server max_allowed_packet or wait_timeout]";
    }
    return '';
}

function escapeEnvSingleQuoted(string $val): string {
    if (strpos($val, "\n") !== false || strpos($val, "\r") !== false) {
        throw new RuntimeException('Credential values cannot contain newlines');
    }
    return "'" . str_replace("'", "'\"'\"'", $val) . "'";
}

function escapePhpSingleQuoted(string $val): string {
    return "'" . str_replace(["\\", "'"], ["\\\\", "\\'"], $val) . "'";
}

function rewriteSiteDbConfig(string $siteRoot, string $dbName, string $dbUser, string $dbPass, string $dbHost, ?string $siteUrl): void {
    $candidates = [$siteRoot];
    $parent = dirname($siteRoot);
    if ($parent && $parent !== $siteRoot && is_dir($parent) && file_exists($parent . '/.env')) {
        $candidates[] = $parent;
    }

    foreach ($candidates as $dir) {
        $envFile = $dir . '/.env';
        if (file_exists($envFile)) {
            @chmod($envFile, 0644);
            $envContent = file_get_contents($envFile);
            if ($envContent === false) continue;

            $envReplacements = [
                'DB_NAME'     => escapeEnvSingleQuoted($dbName),
                'DB_USER'     => escapeEnvSingleQuoted($dbUser),
                'DB_PASSWORD' => escapeEnvSingleQuoted($dbPass),
                'DB_HOST'     => escapeEnvSingleQuoted($dbHost),
            ];
            if ($siteUrl) {
                $envReplacements['WP_HOME']    = escapeEnvSingleQuoted($siteUrl);
                $envReplacements['WP_SITEURL'] = escapeEnvSingleQuoted(rtrim($siteUrl, '/') . '/wp');
            }
            foreach ($envReplacements as $key => $quotedVal) {
                $envContent = preg_replace_callback(
                    '/^' . preg_quote($key, '/') . '\s*=.*$/m',
                    static function () use ($key, $quotedVal): string {
                        return $key . '=' . $quotedVal;
                    },
                    $envContent
                );
            }
            if (preg_match('/^DATABASE_URL\s*=/m', $envContent)) {
                $parsed = parseDbHostForMysql($dbHost);
                $portPart = $parsed['port'] ? ':' . $parsed['port'] : '';
                $hostPart = strpos($parsed['host'], ':') !== false ? '[' . $parsed['host'] . ']' : $parsed['host'];
                $dbUrl = 'mysql://' . rawurlencode($dbUser) . ':' . rawurlencode($dbPass) . '@' . $hostPart . $portPart . '/' . rawurlencode($dbName);
                $envContent = preg_replace_callback(
                    '/^DATABASE_URL\s*=.*$/m',
                    static function () use ($dbUrl): string {
                        return 'DATABASE_URL=' . escapeEnvSingleQuoted($dbUrl);
                    },
                    $envContent
                );
            }
            file_put_contents($envFile, $envContent);
            return;
        }
    }

    $configFile = $siteRoot . '/wp-config.php';
    if (!file_exists($configFile)) {
        $configFile = $siteRoot . '/config/application.php';
    }
    if (file_exists($configFile)) {
        @chmod($configFile, 0644);
        $configContent = file_get_contents($configFile);
        if ($configContent === false) return;

        $phpConsts = [
            'DB_NAME'     => escapePhpSingleQuoted($dbName),
            'DB_USER'     => escapePhpSingleQuoted($dbUser),
            'DB_PASSWORD' => escapePhpSingleQuoted($dbPass),
            'DB_HOST'     => escapePhpSingleQuoted($dbHost),
        ];
        foreach ($phpConsts as $const => $phpLiteral) {
            $configContent = preg_replace_callback(
                "/define\s*\(\s*['\"]" . preg_quote($const, '/') . "['\"]\s*,\s*['\"][^'\"]*['\"]\s*\)/",
                static function () use ($const, $phpLiteral): string {
                    return "define('{$const}', {$phpLiteral})";
                },
                $configContent
            );
            $configContent = preg_replace_callback(
                "/Config::define\s*\(\s*['\"]" . preg_quote($const, '/') . "['\"]\s*,\s*['\"][^'\"]*['\"]\s*\)/",
                static function () use ($const, $phpLiteral): string {
                    return "Config::define('{$const}', {$phpLiteral})";
                },
                $configContent
            );
        }
        file_put_contents($configFile, $configContent);

        $lintOut = [];
        $lintCode = 0;
        exec('php -l ' . escapeshellarg($configFile) . ' 2>&1', $lintOut, $lintCode);
        if ($lintCode !== 0) {
            throw new RuntimeException('Generated config file failed PHP syntax check: ' . implode(' ', $lintOut));
        }
    }
}

function validateLinkTargetWithinRoot(string $memberPath, string $linkTarget, string $archiveRoot): bool {
    if ($linkTarget === '' || $linkTarget[0] === '/') {
        return false;
    }
    $memberDir = dirname($memberPath);
    $combined = ($memberDir === '.' ? '' : $memberDir . '/') . $linkTarget;
    $parts = [];
    foreach (explode('/', $combined) as $seg) {
        if ($seg === '' || $seg === '.') continue;
        if ($seg === '..') {
            if (empty($parts)) return false;
            array_pop($parts);
        } else {
            $parts[] = $seg;
        }
    }
    if (empty($parts)) return false;
    return $parts[0] === $archiveRoot;
}

if ($restore) {
    if (!$file || !file_exists($file)) {
        fwrite(STDERR, "ERROR: --file must point to an existing backup archive\n");
        exit(1);
    }

    // Inspect the archive before touching site files. Older callers omit --type.
    $members = [];
    $listCode = 0;
    exec('tar -tzf ' . escapeshellarg($file) . ' 2>/dev/null', $members, $listCode);
    if ($listCode !== 0 || empty($members)) {
        fwrite(STDERR, "ERROR: Backup archive is unreadable or empty\n");
        exit(1);
    }
    $verboseLines = [];
    $vCode = 0;
    exec('tar -tvzf ' . escapeshellarg($file) . ' 2>/dev/null', $verboseLines, $vCode);

    $sqlMembers = [];
    $topRoots = [];
    foreach ($members as $rawMember) {
        $member = preg_replace('#^\./#', '', $rawMember);
        if ($member === '' || $member === '.') continue;
        if ($member[0] === '/' || preg_match('#(^|/)\.\.(/|$)#', $member)) {
            fwrite(STDERR, "ERROR: Backup archive contains an unsafe path\n");
            exit(1);
        }
        if (preg_match('/^forge_db_[a-zA-Z0-9_]+\.sql$/D', $member)) {
            $sqlMembers[] = $rawMember;
        } else {
            $firstSeg = explode('/', rtrim($member, '/'), 2)[0];
            if ($firstSeg !== '') {
                $topRoots[$firstSeg] = true;
            }
        }
    }

    $archiveSiteRoot = null;
    if (count($topRoots) > 1) {
        fwrite(STDERR, "ERROR: Backup archive contains multiple top-level directories (" . implode(', ', array_keys($topRoots)) . ")\n");
        exit(1);
    } elseif (count($topRoots) === 1) {
        $archiveSiteRoot = (string)array_key_first($topRoots);
    }
    $hasSiteFiles = $archiveSiteRoot !== null;

    // Validate entry types and symlink/hardlink targets via tar -tvzf (#65)
    if ($vCode === 0 && !empty($verboseLines)) {
        foreach ($verboseLines as $vLine) {
            if ($vLine === '') continue;
            $typeChar = $vLine[0];
            if (in_array($typeChar, ['c', 'b', 'p'], true)) {
                fwrite(STDERR, "ERROR: Backup archive contains disallowed special file entry\n");
                exit(1);
            }
            if ($typeChar === 'l' && preg_match('/\s(\S+)\s+->\s+(.+)$/', $vLine, $lm)) {
                $mPath = preg_replace('#^\./#', '', trim($lm[1]));
                $target = trim($lm[2]);
                if ($archiveSiteRoot === null || !validateLinkTargetWithinRoot($mPath, $target, $archiveSiteRoot)) {
                    fwrite(STDERR, "ERROR: Backup archive contains symlink escaping site root ({$mPath} -> {$target})\n");
                    exit(1);
                }
            } elseif ($typeChar === 'h' && preg_match('/\s(\S+)\s+link to\s+(.+)$/', $vLine, $hm)) {
                $mPath = preg_replace('#^\./#', '', trim($hm[1]));
                $target = preg_replace('#^\./#', '', trim($hm[2]));
                if ($archiveSiteRoot === null || $target === '' || $target[0] === '/' || explode('/', $target, 2)[0] !== $archiveSiteRoot) {
                    fwrite(STDERR, "ERROR: Backup archive contains hardlink escaping site root ({$mPath} -> {$target})\n");
                    exit(1);
                }
            }
        }
    }

    $restoreType = $opts['type'] ?? ($hasSiteFiles ? (empty($sqlMembers) ? 'files_only' : 'full') : 'db_only');
    if (!in_array($restoreType, ['full', 'db_only', 'files_only', 'incremental'], true)) {
        fwrite(STDERR, "ERROR: Unsupported restore type\n");
        exit(1);
    }
    $restoreFiles = $restoreType !== 'db_only';
    $restoreDatabase = $restoreType !== 'files_only';
    if (($restoreFiles && !$hasSiteFiles) || ($restoreDatabase && count($sqlMembers) !== 1)) {
        fwrite(STDERR, "ERROR: Backup archive does not contain the required site files or database dump\n");
        exit(1);
    }

    $hasCliCreds = !empty($cliDbName) && !empty($cliDbUser) && !empty($cliDbPass) && !empty($cliDbHost);
    if ($isCrossEnv && $restoreDatabase && !$hasCliCreds) {
        fwrite(STDERR, "ERROR: Cross-environment database restore requires stored target DB credentials\n");
        exit(1);
    }

    $sqlFiles = [];
    if ($restoreDatabase) {
        $sqlCode = 0;
        $sqlOut = [];
        exec('tar -xzf ' . escapeshellarg($file) . ' -C ' . escapeshellarg($runStageDir) . ' --no-same-owner -- ' . escapeshellarg($sqlMembers[0]) . ' 2>&1', $sqlOut, $sqlCode);
        if ($sqlCode !== 0) {
            fwrite(STDERR, "ERROR: Could not stage the database dump\n");
            exit(1);
        }
        $stagedSql = $runStageDir . '/' . preg_replace('#^\./#', '', $sqlMembers[0]);
        if (!file_exists($stagedSql)) {
            fwrite(STDERR, "ERROR: Staged database dump file is missing\n");
            exit(1);
        }
        chmod($stagedSql, 0600);
        $sqlFiles[] = $stagedSql;
    }

    // ── Extract into private staging first, rewrite config, then atomically swap ──
    $extractParent = dirname($docrootTrimmed);
    $stagedSiteRoot = null;
    if ($restoreFiles) {
        $stagingExtractDir = $runStageDir . '/extract';
        if (!is_dir($stagingExtractDir) && !@mkdir($stagingExtractDir, 0700, true)) {
            fwrite(STDERR, "ERROR: Could not create private restore extraction directory\n");
            exit(1);
        }

        $tarFlags = '--no-same-owner --no-same-permissions --touch --unlink-first --warning=no-timestamp';
        if (tarSupportsCheckpoint()) {
            $tarFlags .= " --checkpoint=5000 --checkpoint-action=" . escapeshellarg("echo=[progress] tar extract record #%u");
        }
        $cmd = "tar -xzf " . escapeshellarg($file) . " -C " . escapeshellarg($stagingExtractDir) . " " . $tarFlags . " -- " . escapeshellarg($archiveSiteRoot) . " 2>&1";
        ['code' => $code, 'output' => $out] = runTrackedCommand($cmd, null, null, 'tar extract');
        if ($code > 0) {
            $nonFatal = true;
            foreach ($out as $line) {
                $line = trim($line);
                if (empty($line)) continue;
                if (stripos($line, 'Cannot utime') !== false ||
                    stripos($line, 'Cannot change ownership') !== false ||
                    stripos($line, 'Cannot change mode') !== false ||
                    stripos($line, 'time stamp') !== false ||
                    stripos($line, 'Exiting with failure status') !== false) {
                    continue;
                }
                $nonFatal = false;
                break;
            }
            $candidateDir = $stagingExtractDir . '/' . $archiveSiteRoot;
            if ($nonFatal && is_dir($candidateDir)) {
                fwrite(STDERR, "WARNING: tar exited {$code} with non-fatal attribute warnings — proceeding with restore: " . implode(" | ", array_slice($out, 0, 5)) . "\n");
            } else {
                fwrite(STDERR, "ERROR: restore (files) failed (exit {$code}): " . implode("\n", $out) . "\n");
                exit($code ?: 1);
            }
        }

        $stagedSiteRoot = $stagingExtractDir . '/' . $archiveSiteRoot;
        if (!is_dir($stagedSiteRoot) || is_link($stagedSiteRoot)) {
            fwrite(STDERR, "ERROR: Extracted site root is missing or invalid in staging\n");
            exit(1);
        }

        // Post-extraction realpath check on symlinks (#65)
        $stagedReal = realpath($stagedSiteRoot);
        $symOut = [];
        exec('find ' . escapeshellarg($stagedSiteRoot) . ' -type l 2>/dev/null', $symOut);
        foreach ($symOut as $symPath) {
            $resolved = realpath($symPath);
            if ($resolved === false || ($stagedReal !== false && strpos($resolved . '/', $stagedReal . '/') !== 0)) {
                fwrite(STDERR, "ERROR: Extracted symlink escapes target site root: {$symPath}\n");
                exit(1);
            }
        }

        // Rewrite target config inside staging BEFORE swapping live (#16, #22)
        if ($hasCliCreds) {
            rewriteSiteDbConfig($stagedSiteRoot, $cliDbName, $cliDbUser, $cliDbPass, $cliDbHost, $cliSiteUrl);
        }

        // Atomic swap into live $docroot (#14, #13)
        $backupOldDir = $extractParent . '/.forge_restore_prev_' . $runToken;
        $swappedInPlace = false;
        if (file_exists($docrootTrimmed) || is_link($docrootTrimmed)) {
            exec('chattr -R -i -a ' . escapeshellarg($docrootTrimmed) . ' 2>/dev/null || true');
            $movedAside = @rename($docrootTrimmed, $backupOldDir);
            if (!$movedAside) {
                exec('find ' . escapeshellarg($docrootTrimmed) . ' -type d -exec chmod 755 {} + 2>/dev/null; chmod -R u+w ' . escapeshellarg($docrootTrimmed) . ' 2>/dev/null || true');
                $movedAside = @rename($docrootTrimmed, $backupOldDir);
            }
            if (!$movedAside) {
                // Handles EXDEV (e.g. Docker overlayfs lower-layer dir) cleanly
                $mvAsideOut = [];
                $mvAsideCode = 0;
                exec('mv ' . escapeshellarg($docrootTrimmed) . ' ' . escapeshellarg($backupOldDir) . ' 2>&1', $mvAsideOut, $mvAsideCode);
                $movedAside = ($mvAsideCode === 0 && !file_exists($docrootTrimmed));
            }
            if (!$movedAside) {
                // Mountpoint / unmovable directory: snapshot contents aside and sync in-place
                if (!@mkdir($backupOldDir, 0700, true) && !is_dir($backupOldDir)) {
                    fwrite(STDERR, "ERROR: Could not create fallback backup directory for in-place restore\n");
                    exit(1);
                }
                $cpAsideOut = [];
                $cpAsideCode = 0;
                exec('cp -a ' . escapeshellarg($docrootTrimmed) . '/. ' . escapeshellarg($backupOldDir) . '/ 2>&1', $cpAsideOut, $cpAsideCode);
                if ($cpAsideCode !== 0) {
                    exec('rm -rf ' . escapeshellarg($backupOldDir) . ' 2>/dev/null || true');
                    fwrite(STDERR, "ERROR: Could not move existing docroot aside for atomic swap: " . implode("\n", $cpAsideOut) . "\n");
                    exit(1);
                }

                $rsyncBin = trim(shell_exec('command -v rsync 2>/dev/null') ?? '');
                $syncOut = [];
                $syncCode = 0;
                if ($rsyncBin !== '') {
                    exec(escapeshellarg($rsyncBin) . ' -a --delete ' . escapeshellarg($stagedSiteRoot . '/') . ' ' . escapeshellarg($docrootTrimmed . '/') . ' 2>&1', $syncOut, $syncCode);
                } else {
                    exec('find ' . escapeshellarg($docrootTrimmed) . ' -mindepth 1 -maxdepth 1 -exec rm -rf {} + 2>&1 && cp -a ' . escapeshellarg($stagedSiteRoot) . '/. ' . escapeshellarg($docrootTrimmed) . '/ 2>&1', $syncOut, $syncCode);
                }
                if ($syncCode !== 0) {
                    // Best-effort rollback from $backupOldDir
                    exec('find ' . escapeshellarg($docrootTrimmed) . ' -mindepth 1 -maxdepth 1 -exec rm -rf {} + 2>/dev/null; cp -a ' . escapeshellarg($backupOldDir) . '/. ' . escapeshellarg($docrootTrimmed) . '/ 2>/dev/null || true');
                    exec('rm -rf ' . escapeshellarg($backupOldDir) . ' 2>/dev/null || true');
                    fwrite(STDERR, "ERROR: In-place restore swap failed (rolled back): " . implode("\n", $syncOut) . "\n");
                    exit(1);
                }
                $swappedInPlace = true;
            }
        }

        if (!$swappedInPlace && !@rename($stagedSiteRoot, $docrootTrimmed)) {
            // Rename across filesystems (/tmp -> /var/www) falls back to mv/cp; rollback on failure
            $mvOut = [];
            $mvCode = 0;
            exec('mv ' . escapeshellarg($stagedSiteRoot) . ' ' . escapeshellarg($docrootTrimmed) . ' 2>&1', $mvOut, $mvCode);
            if ($mvCode !== 0) {
                if (is_dir($backupOldDir) && !file_exists($docrootTrimmed)) {
                    @rename($backupOldDir, $docrootTrimmed) || exec('mv ' . escapeshellarg($backupOldDir) . ' ' . escapeshellarg($docrootTrimmed) . ' 2>/dev/null || true');
                }
                fwrite(STDERR, "ERROR: Failed to swap staged site into docroot (rolled back): " . implode("\n", $mvOut) . "\n");
                exit(1);
            }
        }

        if (is_dir($backupOldDir)) {
            exec('rm -rf ' . escapeshellarg($backupOldDir) . ' 2>/dev/null || true');
        }
        fwrite(STDERR, "Atomically swapped restored files into: {$docrootTrimmed}\n");
    }

    // ── Database import ────────────────────────────────────────────────────
    $dbImported = false;

    if (!empty($sqlFiles)) {
        $sqlFile = $sqlFiles[0];

        // Resolve credentials: CLI inputs override on-disk config; cross-env never falls back to extracted source files (#16)
        $creds = $hasCliCreds
            ? ['DB_NAME' => $cliDbName, 'DB_USER' => $cliDbUser, 'DB_PASSWORD' => $cliDbPass, 'DB_HOST' => $cliDbHost]
            : ($isCrossEnv ? [] : parseWpConfig($docrootTrimmed));

        $canImport = !empty($creds['DB_NAME']) && !empty($creds['DB_USER'])
            && !empty($creds['DB_PASSWORD']) && !empty($creds['DB_HOST']);

        if ($canImport) {
            $cnfBuilt = buildMyCnfContent(
                $creds['DB_USER'],
                $creds['DB_PASSWORD'],
                $creds['DB_HOST'],
                $creds['DB_PORT'] ?? null
            );

            $mycnfFile = $runStageDir . '/forge_restore_mycnf_' . $runToken . '.cnf';
            file_put_contents($mycnfFile, $cnfBuilt['content']);
            chmod($mycnfFile, 0600);
            $forgeCleanupState['mycnf'] = $mycnfFile;

            $importCmd = sprintf(
                'HOME=/nonexistent mysql --defaults-extra-file=%s %s 2>&1',
                escapeshellarg($mycnfFile),
                escapeshellarg($creds['DB_NAME'])
            );
            ['code' => $importCode, 'output' => $importOut] = runTrackedCommand($importCmd, null, $sqlFile, 'DB import');
            @unlink($mycnfFile);
            $forgeCleanupState['mycnf'] = null;

            if ($importCode !== 0) {
                $importErrText = implode("\n", $importOut);
                $hint = formatMysqlPacketHint($importErrText, 'DB import');
                fwrite(STDERR, "ERROR: DB import failed (exit {$importCode}): {$importErrText}{$hint}\n");
                @unlink($sqlFile);
                exit($importCode);
            } else {
                $dbImported = true;
                fwrite(STDERR, "DB imported: {$creds['DB_NAME']} from " . basename($sqlFile) . "\n");
            }
        } else {
            fwrite(STDERR, "ERROR: SQL dump found but DB credentials could not be resolved\n");
            exit(1);
        }

        @unlink($sqlFile);
    }

    if ($restoreFiles) {
        fixSiteOwnershipAndPermissions($docrootTrimmed);
    }

    $forgeCleanupState['succeeded'] = true;
    echo json_encode(['status' => 'restored', 'file' => $file, 'db_imported' => $dbImported]) . "\n";
    exit(0);
}

/**
 * Robustly detect site user and web server group, unlock immutable attributes,
 * and enforce secure file ownership and permissions across WordPress/Bedrock.
 */
function fixSiteOwnershipAndPermissions(string $docroot): array {
    $root = rtrim($docroot, '/');
    $parentDir = dirname($root);

    // 1. Detect Owner (parentDir -> docroot -> path user -> inner files -> common fallback)
    $owner = null;
    exec('stat -c %U ' . escapeshellarg($parentDir) . ' 2>/dev/null', $pOut, $pCode);
    if ($pCode === 0 && !empty($pOut[0]) && trim($pOut[0]) !== 'root' && preg_match('/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/', trim($pOut[0]))) {
        $owner = trim($pOut[0]);
    }
    if (!$owner) {
        exec('stat -c %U ' . escapeshellarg($root) . ' 2>/dev/null', $sOut, $sCode);
        if ($sCode === 0 && !empty($sOut[0]) && trim($sOut[0]) !== 'root' && preg_match('/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/', trim($sOut[0]))) {
            $owner = trim($sOut[0]);
        }
    }
    if (!$owner && preg_match('#/home/([^/]+)#', $root, $m)) {
        $cand = $m[1];
        if (preg_match('/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/', $cand)) {
            exec('id -u ' . escapeshellarg($cand) . ' 2>/dev/null', $uOut, $uCode);
            if ($uCode === 0) {
                $owner = $cand;
            }
        }
    }
    if (!$owner) {
        exec('find ' . escapeshellarg($root) . ' -maxdepth 3 ! -user root -printf "%u\n" 2>/dev/null | head -1', $fOut, $fCode);
        if ($fCode === 0 && !empty($fOut[0]) && trim($fOut[0]) !== 'root' && preg_match('/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/', trim($fOut[0]))) {
            $owner = trim($fOut[0]);
        }
    }
    if (!$owner) {
        foreach (['www-data', 'nginx', 'apache'] as $fallbackUser) {
            exec('id -u ' . escapeshellarg($fallbackUser) . ' 2>/dev/null', $fbOut, $fbCode);
            if ($fbCode === 0) {
                $owner = $fallbackUser;
                break;
            }
        }
    }

    // 2. Detect Web Group (prefer OLS nogroup on LiteSpeed hosts; otherwise match active PHP/web worker group)
    $webGroup = $owner ?: 'nogroup';
    $groupProbe = 'if [ -d /usr/local/lsws ]; then '
        . 'for g in nogroup nobody www-data nginx apache; do if getent group "$g" >/dev/null 2>&1; then echo "$g"; exit 0; fi; done; '
        . 'else '
        . 'wp_proc_grp=$( (ps -eo user:32,group:32,comm 2>/dev/null || ps -o user,group,comm 2>/dev/null) | awk \'$1 != "root" && $1 != "USER" && $3 ~ /^(\\{?php-fpm|lsphp|litespeed|apache2|httpd)/ {print $2; exit}\'); '
        . 'if [ -n "$wp_proc_grp" ] && getent group "$wp_proc_grp" >/dev/null 2>&1; then echo "$wp_proc_grp"; exit 0; fi; '
        . 'for g in www-data nginx apache nobody nogroup; do if getent group "$g" >/dev/null 2>&1; then echo "$g"; exit 0; fi; done; '
        . 'fi; echo ' . escapeshellarg($owner ?: 'root');
    exec($groupProbe, $gOut, $gCode);
    if ($gCode === 0 && !empty($gOut[0]) && trim($gOut[0])) {
        $webGroup = trim($gOut[0]);
    }

    // 3. Unlock & apply standard directory / file permissions (preserving +x and private modes)
    exec('chattr -R -i -a ' . escapeshellarg($root) . ' 2>/dev/null || true');
    exec('chmod -R u+w ' . escapeshellarg($root) . ' 2>/dev/null || true');
    exec('find ' . escapeshellarg($root) . ' -type d -exec chmod 755 {} + 2>/dev/null');
    exec('find ' . escapeshellarg($root) . ' -type f -perm /111 -exec chmod 755 {} + 2>/dev/null; find ' . escapeshellarg($root) . ' -type f ! -perm /111 -perm /077 -exec chmod 644 {} + 2>/dev/null');

    if ($owner) {
        exec('chown -R ' . escapeshellarg($owner . ':' . $owner) . ' ' . escapeshellarg($root) . ' 2>&1');
        exec('chown ' . escapeshellarg($owner . ':' . $webGroup) . ' ' . escapeshellarg($root) . ' 2>&1');
        exec('chmod 750 ' . escapeshellarg($root) . ' 2>&1');
    }

    // Step 4: Secure sensitive config files (chmod 440)
    $sensitiveConfigs = [
        $root . '/wp-config.php',
        $root . '/web/wp-config.php',
        $root . '/.env',
        $root . '/web/.env',
        $root . '/.env.local',
        $root . '/web/.env.local',
        $root . '/config/application.php',
    ];
    foreach ($sensitiveConfigs as $cfg) {
        if (file_exists($cfg)) {
            if ($owner) {
                exec('chown ' . escapeshellarg($owner . ':' . $webGroup) . ' ' . escapeshellarg($cfg) . ' 2>/dev/null || true');
            }
            exec('chmod 440 ' . escapeshellarg($cfg) . ' 2>/dev/null || true');
        }
    }

    // Step 5: Ensure uploads & cache directories are 755 and owned by user
    foreach ([$root . '/wp-content/uploads', $root . '/web/app/uploads', $root . '/wp-content/cache', $root . '/web/app/cache', $root . '/storage'] as $upDir) {
        if (is_dir($upDir)) {
            exec('chmod 755 ' . escapeshellarg($upDir) . ' 2>/dev/null || true');
            if ($owner) {
                exec('chown -R ' . escapeshellarg($owner . ':' . $owner) . ' ' . escapeshellarg($upDir) . ' 2>/dev/null || true');
            }
        }
    }

    if ($owner) {
        fwrite(STDERR, "Fixed ownership: {$owner}:{$webGroup} on {$root}, {$owner}:{$owner} on contents (755/644), 440 on configs\n");
    } else {
        fwrite(STDERR, "Applied safe permissions on {$root} (750 docroot, 755 dirs, 644 files, 440 configs)\n");
    }

    return ['owner' => $owner, 'webGroup' => $webGroup];
}

// Parse DB credentials — tries Bedrock .env first, then wp-config.php, then config/application.php
// Also inspects parent directory for Roots Bedrock setups where docroot is site/web
function parseWpConfig(string $docroot): array {
    $candidates = [$docroot];
    $parent = dirname($docroot);
    if ($parent && $parent !== $docroot && is_dir($parent)) {
        $candidates[] = $parent;
    }

    foreach ($candidates as $dir) {
        $envFile = $dir . '/.env';
        if (file_exists($envFile)) {
            $creds = parseEnvFile($envFile);
            if (!empty($creds['DB_NAME'])) return $creds;
        }

        $configFile = $dir . '/wp-config.php';
        if (!file_exists($configFile)) {
            $configFile = $dir . '/config/application.php';
        }
        if (file_exists($configFile)) {
            $content = file_get_contents($configFile);
            $creds = [];
            foreach (['DB_NAME', 'DB_USER', 'DB_PASSWORD', 'DB_HOST'] as $const) {
                if (preg_match("/define\s*\(\s*['\"]" . $const . "['\"]\s*,\s*['\"]([^'\"]+)['\"]\s*\)/", $content, $m)) {
                    $creds[$const] = $m[1];
                } elseif (preg_match("/Config::define\s*\(\s*['\"]" . $const . "['\"]\s*,\s*['\"]([^'\"]+)['\"]\s*\)/", $content, $m)) {
                    $creds[$const] = $m[1];
                } elseif (preg_match("/" . $const . "\s*=\s*['\"]([^'\"]+)['\"]/", $content, $m)) {
                    $creds[$const] = $m[1];
                }
            }
            if (!empty($creds['DB_NAME'])) return $creds;
        }
    }

    return [];
}

/**
 * Parse a .env file for DB credentials.
 */
function parseEnvFile(string $path): array {
    $creds = [];
    $lines = file($path, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
    if ($lines === false) return [];
    foreach ($lines as $line) {
        $line = trim($line);
        if ($line === '' || $line[0] === '#') continue;
        if (strpos($line, '=') === false) continue;
        if (strncasecmp($line, 'export ', 7) === 0) {
            $line = ltrim(substr($line, 7));
        }
        list($key, $value) = explode('=', $line, 2);
        $key   = trim($key);
        $value = trim($value);
        if (strlen($value) >= 2) {
            $first = $value[0];
            $last  = $value[strlen($value) - 1];
            if (($first === '"' && $last === '"') || ($first === "'" && $last === "'")) {
                $value = substr($value, 1, -1);
            }
        }
        if (in_array($key, ['DB_NAME', 'DB_USER', 'DB_PASSWORD', 'DB_HOST', 'DB_PORT'], true)) {
            $creds[$key] = $value;
        }
    }
    if (empty($creds['DB_NAME'])) {
        $rawLines = file($path, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
        if ($rawLines !== false) {
            foreach ($rawLines as $rawLine) {
                $rawLine = trim($rawLine);
                if (strncmp($rawLine, 'DATABASE_URL=', 13) === 0) {
                    $url    = trim(substr($rawLine, 13), " \t\"'");
                    $parsed = parse_url($url);
                    if ($parsed !== false && isset($parsed['path'])) {
                        if (!empty($parsed['user'])) $creds['DB_USER']     = urldecode($parsed['user']);
                        if (!empty($parsed['pass'])) $creds['DB_PASSWORD'] = urldecode($parsed['pass']);
                        if (!empty($parsed['host'])) $creds['DB_HOST']     = $parsed['host'];
                        if (!empty($parsed['path'])) $creds['DB_NAME']     = ltrim($parsed['path'], '/');
                        if (!empty($parsed['port'])) $creds['DB_PORT']     = (string)$parsed['port'];
                    }
                    break;
                }
            }
        }
    }
    if (!empty($creds['DB_NAME']) && empty($creds['DB_HOST'])) {
        $creds['DB_HOST'] = 'localhost';
    }
    return $creds;
}

function estimateMysqlBytes(string $mycnfFile, string $dbPort, string $dbName): int {
    $query = sprintf(
        "SELECT COALESCE(SUM(data_length + index_length), 0) FROM information_schema.TABLES WHERE table_schema='%s'",
        str_replace("'", "''", $dbName)
    );
    $cmd = sprintf(
        'HOME=/nonexistent mysql --defaults-extra-file=%s%s -N -s -e %s 2>/dev/null',
        escapeshellarg($mycnfFile),
        $dbPort,
        escapeshellarg($query)
    );
    exec($cmd, $qOut, $qCode);
    if ($qCode === 0 && isset($qOut[0]) && is_numeric(trim($qOut[0]))) {
        return (int)trim($qOut[0]);
    }
    return 0;
}

function estimateDirectoryBytes(string $path): int {
    exec('du -sk ' . escapeshellarg($path) . ' 2>/dev/null', $dOut, $dCode);
    if ($dCode === 0 && !empty($dOut[0]) && preg_match('/^(\d+)/', trim($dOut[0]), $m)) {
        return ((int)$m[1]) * 1024;
    }
    return 0;
}

function assertDiskFreeSpace(string $targetPath, int $requiredBytes, string $stageLabel): void {
    $probeDir = is_dir($targetPath) ? $targetPath : dirname($targetPath);
    if (!is_dir($probeDir)) {
        return;
    }
    $free = @disk_free_space($probeDir);
    if ($free !== false && $free < $requiredBytes) {
        $freeMb = round($free / 1048576, 1);
        $reqMb = round($requiredBytes / 1048576, 1);
        fwrite(STDERR, "ERROR: ENOSPC: Insufficient disk space during {$stageLabel} in {$probeDir} ({$freeMb} MB available, {$reqMb} MB required)\n");
        exit(1);
    }
}

function classifyTarWarnings(array $tarLines): array {
    $benign = [];
    $critical = [];
    $benignPattern = '/^(?:\.\/)?[^\/]+\/(?:(?:wp-content|web\/app|app)\/(?:uploads\/(?:bb-plugin\/)?)?cache)(?:\/|$)|(?:^|\/)(?:et-cache|et_temp|litespeed|uploads\/elementor\/css|storage\/framework\/cache)(?:\/|$)|\.log(?:\.\d+)?$|\/sess_[a-zA-Z0-9]+$/i';

    foreach ($tarLines as $line) {
        $trimmed = trim($line);
        if ($trimmed === '') continue;
        if (preg_match('/^tar:\s*(.+?):\s*(?:file changed as we read it|File removed before we read it|file shrank by)/i', $trimmed, $m)) {
            $changedPath = trim($m[1]);
            if (preg_match($benignPattern, $changedPath)) {
                $benign[] = $changedPath;
            } else {
                $critical[] = $changedPath;
            }
        }
    }

    return [
        'benign_files' => array_values(array_unique($benign)),
        'critical_files' => array_values(array_unique($critical)),
    ];
}

function sedEscapeRegex(string $value): string {
    return preg_replace('/([.\[\]^$*|\\\\\/])/', '\\\\$1', $value) ?? $value;
}

$parts        = [];
$dbDumpFile   = null;
$isIncremental = ($type === 'incremental');

if ($type === 'full' || $type === 'db_only' || $isIncremental) {
    $creds = parseWpConfig($resolvedDocroot);
    $credSource = 'filesystem';

    $missingCred = false;
    foreach (['DB_NAME', 'DB_USER', 'DB_PASSWORD', 'DB_HOST'] as $required) {
        if (empty($creds[$required])) { $missingCred = true; break; }
    }
    if ($missingCred && $cliDbName && $cliDbUser && $cliDbPass && $cliDbHost) {
        $creds['DB_NAME']     = $cliDbName;
        $creds['DB_USER']     = $cliDbUser;
        $creds['DB_PASSWORD'] = $cliDbPass;
        $creds['DB_HOST']     = $cliDbHost;
        $credSource = 'stored (CLI fallback)';
    }

    foreach (['DB_NAME', 'DB_USER', 'DB_PASSWORD', 'DB_HOST'] as $required) {
        if (empty($creds[$required])) {
            fwrite(
                STDERR,
                "ERROR: Missing or empty credential '{$required}'. Checked .env, wp-config.php, and config/application.php under {$resolvedDocroot} and stored Forge DB credentials. Use backup type 'files_only' for non-database sites or configure WordPress database credentials before retrying.\n"
            );
            exit(1);
        }
    }

    fwrite(STDERR, "DB creds source={$credSource} user={$creds['DB_USER']} db={$creds['DB_NAME']} host={$creds['DB_HOST']}\n");

    $dbDumpFile = $runStageDir . '/forge_db_' . $runToken . '.sql';
    $stderrFile = $runStageDir . '/forge_db_err_' . $runToken . '.txt';
    @touch($dbDumpFile);
    @chmod($dbDumpFile, 0600);

    $cnfBuilt = buildMyCnfContent(
        $creds['DB_USER'],
        $creds['DB_PASSWORD'],
        $creds['DB_HOST'],
        $creds['DB_PORT'] ?? null
    );

    $mycnfFile = $runStageDir . '/forge_mycnf_' . $runToken . '.cnf';
    file_put_contents($mycnfFile, $cnfBuilt['content']);
    chmod($mycnfFile, 0600);
    $forgeCleanupState['mycnf'] = $mycnfFile;

    $estDbBytes = estimateMysqlBytes($mycnfFile, '', $creds['DB_NAME']);
    if ($estDbBytes > 0) {
        $requiredDbSpace = (int)ceil($estDbBytes * 1.2) + (32 * 1048576);
        assertDiskFreeSpace($runStageDir, $requiredDbSpace, 'mysqldump staging');
    }

    $dumpHelp = (string)@shell_exec('mysqldump --help 2>&1');
    $extraDumpFlags = [];
    if (strpos($dumpHelp, '--no-tablespaces') !== false) {
        $extraDumpFlags[] = '--no-tablespaces';
    }
    if (strpos($dumpHelp, '--set-gtid-purged') !== false) {
        $extraDumpFlags[] = '--set-gtid-purged=OFF';
    }
    $extraDumpFlagStr = $extraDumpFlags ? ' ' . implode(' ', $extraDumpFlags) : '';

    $cmd = sprintf(
        'HOME=/nonexistent mysqldump --defaults-extra-file=%s --single-transaction --quick%s %s > %s 2>%s',
        escapeshellarg($mycnfFile),
        $extraDumpFlagStr,
        escapeshellarg($creds['DB_NAME']),
        escapeshellarg($dbDumpFile),
        escapeshellarg($stderrFile)
    );
    ['code' => $code, 'output' => $out] = runTrackedCommand($cmd, $dbDumpFile, null, 'mysqldump');
    @unlink($mycnfFile);
    $forgeCleanupState['mycnf'] = null;
    if ($code !== 0) {
        $errDetail = file_exists($stderrFile) ? trim(file_get_contents($stderrFile)) : implode("\n", $out);
        @unlink($stderrFile);
        @unlink($dbDumpFile);
        $hint = formatMysqlPacketHint($errDetail, 'mysqldump');
        fwrite(STDERR, "ERROR: mysqldump failed (exit {$code}): {$errDetail}{$hint}\n");
        exit($code);
    }
    @unlink($stderrFile);
    $parts[] = $dbDumpFile;
}

$basename = $logicalBasename;
$cacheDir = null;
$runCacheRoot = null;
$currentDir = null;

if ($isIncremental) {
    $parentDir = dirname($docrootTrimmed);
    $cacheBaseRoot = $parentDir . '/.forge_backup_cache';
    if (!is_dir($cacheBaseRoot) && !@mkdir($cacheBaseRoot, 0700, true)) {
        fwrite(STDERR, "ERROR: Could not create incremental backup cache root: {$cacheBaseRoot}\n");
        exit(1);
    }
    @chmod($cacheBaseRoot, 0700);

    $envKey = hash('sha256', $resolvedDocroot);
    $cacheDir = $cacheBaseRoot . '/' . $envKey;
    $latestParent = $cacheDir . '/latest';
    $latestDir = $latestParent . '/' . $basename;
    $runCacheRoot = $cacheDir . '/runs/' . $runToken;
    $currentDir = $runCacheRoot . '/' . $basename;
    $forgeCleanupState['runCacheRoot'] = $runCacheRoot;

    @mkdir($cacheDir, 0700, true);
    @chmod($cacheDir, 0700);
    @mkdir($latestParent, 0700, true);
    @mkdir($runCacheRoot, 0700, true);
    @mkdir($currentDir, 0755, true);

    $rsyncFlags = '-a --delete';
    if (is_dir($latestDir)) {
        $rsyncFlags .= ' --link-dest=' . escapeshellarg($latestDir);
    }

    $rsyncCmd = "rsync {$rsyncFlags} " . escapeshellarg($resolvedDocroot . '/') . ' ' . escapeshellarg($currentDir . '/');
    fwrite(STDERR, "Executing incremental rsync: {$rsyncCmd}\n");
    ['code' => $rsyncCode, 'output' => $rsyncOut] = runTrackedCommand($rsyncCmd . ' 2>&1', null, null, 'incremental rsync');
    if ($rsyncCode !== 0) {
        fwrite(STDERR, "ERROR: Incremental rsync failed (exit {$rsyncCode}): " . implode("\n", $rsyncOut) . "\n");
        exec('rm -rf ' . escapeshellarg($runCacheRoot));
        exit($rsyncCode);
    }
}

$outputDir = dirname($output);
if (!is_dir($outputDir)) {
    @mkdir($outputDir, 0700, true);
}

$rawFilesBytes = ($type === 'db_only') ? 0 : estimateDirectoryBytes($resolvedDocroot);
$sqlDumpBytes = ($dbDumpFile && file_exists($dbDumpFile)) ? (int)filesize($dbDumpFile) : 0;
$estimatedRawTotal = $rawFilesBytes + $sqlDumpBytes;
if ($estimatedRawTotal > 0) {
    $requiredTarSpace = (int)ceil($estimatedRawTotal * 0.75) + (32 * 1048576);
    assertDiskFreeSpace($outputDir, $requiredTarSpace, 'archive creation');
}

// Exclude volatile runtime cache and temporary directories without dropping plugin/theme cache/ code
$tarExcludeRoots = array_values(array_unique(array_filter([$basename, $physicalBasename], static function (string $name): bool {
    return $name !== '';
})));
$tarExcludes = [
    '--exclude="*/et-cache/*"',
    '--exclude="*/et_temp/*"',
    '--exclude="*/elementor/css/*"',
    '--exclude="*/litespeed/*"',
    '--exclude="*/node_modules/*"',
    '--exclude="*/storage/framework/cache/*"',
    '--exclude="*/.forge_backup_cache/*"',
];
foreach ($tarExcludeRoots as $excludeRoot) {
    foreach ([
        '/wp-content/cache/*',
        '/wp-content/uploads/cache/*',
        '/wp-content/uploads/bb-plugin/cache/*',
        '/web/app/cache/*',
        '/web/app/uploads/cache/*',
        '/web/app/uploads/bb-plugin/cache/*',
        '/app/cache/*',
        '/app/uploads/cache/*',
        '/app/uploads/bb-plugin/cache/*',
    ] as $runtimeCacheSubpath) {
        $tarExcludes[] = '--exclude=' . escapeshellarg($excludeRoot . $runtimeCacheSubpath);
    }
}
$excludeFlags = ' ' . implode(' ', $tarExcludes) . ' ';

$transformFlag = '';
if ($isSymlinkDocroot && ($type === 'full' || $type === 'files_only') && $physicalBasename !== $logicalBasename) {
    $tarVersion = shell_exec('tar --version 2>/dev/null') ?? '';
    if (stripos($tarVersion, 'GNU tar') !== false) {
        $srcEsc = sedEscapeRegex($physicalBasename);
        $dstEsc = str_replace('/', '\\/', $logicalBasename);
        $transformExpr = "flags=r;s|^" . $srcEsc . "/|" . $dstEsc . "/|;s|^" . $srcEsc . "$|" . $dstEsc . "|";
        $transformFlag = ' --transform=' . escapeshellarg($transformExpr) . ' ';
    } else {
        fwrite(STDERR, "WARNING: Non-GNU tar detected with symlinked docroot name mismatch ({$logicalBasename} -> {$physicalBasename}); archiving resolved directory name\n");
    }
}

$pigz = trim(shell_exec('which pigz 2>/dev/null') ?? '');
if ($pigz) {
    $tarCmd = 'tar --use-compress-program=' . escapeshellarg($pigz) . $excludeFlags . $transformFlag . '-cf ' . escapeshellarg($output);
} else {
    $tarCmd = 'tar -czf ' . escapeshellarg($output) . $excludeFlags . $transformFlag;
}

if ($type === 'full' || $type === 'files_only') {
    if ($isSymlinkDocroot) {
        $tarCmd .= ' -C ' . escapeshellarg(dirname($resolvedDocroot)) . ' ' . escapeshellarg($physicalBasename);
    } else {
        $tarCmd .= ' -C ' . escapeshellarg(dirname($docrootTrimmed)) . ' ' . escapeshellarg($logicalBasename);
    }
} elseif ($isIncremental) {
    $tarCmd .= ' -C ' . escapeshellarg($runCacheRoot) . ' ' . escapeshellarg($logicalBasename);
}

foreach ($parts as $part) {
    $tarCmd .= ' -C ' . escapeshellarg(dirname($part)) . ' ' . escapeshellarg(basename($part));
}

$tarAttempts = 0;
$warnings = ['benign_files' => [], 'critical_files' => []];
$out = [];
$code = 0;

do {
    $tarAttempts++;
    $out = [];
    $code = 0;
    @touch($output);
    @chmod($output, 0600);
    ['code' => $code, 'output' => $out] = runTrackedCommand($tarCmd . ' 2>&1', $output, null, 'tar compress');

    if ($code > 1) {
        @unlink($output);
        if ($isIncremental && $runCacheRoot) {
            exec('rm -rf ' . escapeshellarg($runCacheRoot));
        }
        fwrite(STDERR, "ERROR: tar failed (exit {$code}): " . implode("\n", $out) . "\n");
        exit($code);
    }

    $warnings = ($code === 1)
        ? classifyTarWarnings($out)
        : ['benign_files' => [], 'critical_files' => []];

    if ($code === 1 && !empty($warnings['critical_files']) && $tarAttempts < 2) {
        fwrite(STDERR, "WARNING: tar exited 1 on critical files (" . implode(', ', $warnings['critical_files']) . ") — retrying once for clean snapshot\n");
        @unlink($output);
        continue;
    }
    break;
} while ($tarAttempts < 2);

// Cleanup temp SQL dump now that archive is written
if ($dbDumpFile && file_exists($dbDumpFile)) {
    @unlink($dbDumpFile);
}

if ($code === 1 && !empty($warnings['critical_files'])) {
    @unlink($output);
    if ($isIncremental && $runCacheRoot) {
        exec('rm -rf ' . escapeshellarg($runCacheRoot));
    }
    fwrite(STDERR, "ERROR: Backup inconsistent — critical application files changed during tar after retry: " . implode(', ', $warnings['critical_files']) . "\n");
    exit(1);
}

// Verify archive structural integrity before reporting success
$verifyCode = 0;
$verifyOut = [];
exec('tar -tzf ' . escapeshellarg($output) . ' >/dev/null 2>&1', $verifyOut, $verifyCode);
$size = file_exists($output) ? (int)filesize($output) : 0;
if ($verifyCode !== 0 || $size <= 0) {
    @unlink($output);
    if ($isIncremental && $runCacheRoot) {
        exec('rm -rf ' . escapeshellarg($runCacheRoot));
    }
    fwrite(STDERR, "ERROR: Backup archive failed tar -tzf verification (exit {$verifyCode}, size={$size})\n");
    exit(1);
}

@chmod($output, 0600);

if ($code === 1) {
    fwrite(STDERR, "WARNING: tar exited 1 on benign volatile files (" . implode(', ', $warnings['benign_files']) . ") — verified via tar -tzf\n");
}

if ($isIncremental && $cacheDir && $runCacheRoot) {
    $latestDir = $cacheDir . '/latest/' . $basename;
    $prevLatest = $cacheDir . '/latest/' . $basename . '.prev_' . $runToken;
    if (is_dir($latestDir)) {
        @rename($latestDir, $prevLatest);
    }
    if (@rename($currentDir, $latestDir)) {
        if (is_dir($prevLatest)) {
            exec('rm -rf ' . escapeshellarg($prevLatest));
        }
    } else {
        exec('rm -rf ' . escapeshellarg($latestDir));
        @mkdir($cacheDir . '/latest', 0700, true);
        exec('mv ' . escapeshellarg($currentDir) . ' ' . escapeshellarg($latestDir));
        if (is_dir($prevLatest)) {
            exec('rm -rf ' . escapeshellarg($prevLatest));
        }
    }
    exec('rm -rf ' . escapeshellarg($runCacheRoot));
}

$forgeCleanupState['succeeded'] = true;
echo json_encode([
    'filename' => $output,
    'size' => $size,
    'archive_verified' => true,
    'consistent' => empty($warnings['critical_files']),
    'warnings' => $warnings,
]) . "\n";
exit(0);
