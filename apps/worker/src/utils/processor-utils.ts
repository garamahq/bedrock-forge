import { RemoteExecutorService } from "@bedrock-forge/remote-executor";
import { buildMysqlClientCnfLines } from "@bedrock-forge/shared";
import { StepTracker } from "../services/step-tracker";
import { readFile } from "fs/promises";
import { dirname } from "path";
import { randomBytes } from "crypto";

/**
 * Wrap a string in single quotes for safe shell embedding.
 * Single quotes inside the value are escaped as: ' -> '\''
 */
export function shellQuote(value: string): string {
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

/**
 * Flip http↔https on a URL string.
 * Returns null if the URL doesn't start with http:// or https://.
 */
export function flipProtocol(url: string): string | null {
  if (url.startsWith("https://")) return "http://" + url.slice(8);
  if (url.startsWith("http://")) return "https://" + url.slice(7);
  return null;
}

/**
 * Detect the Unix user and web server group for a WordPress docroot.
 *
 * Owner Detection Strategies:
 * 1. stat parent directory (e.g. /home/<domain>)
 * 2. stat docroot itself
 * 3. extract candidate user from /home/<user>/... path and check `id -u <user>`
 * 4. stat inner files (e.g. wp-content/uploads or any non-root file)
 * 5. fallback to common web server users (www-data, nginx, apache) if present
 *
 * Web Group Detection:
 * Probes existing groups in order: `nogroup` (Debian/Ubuntu OLS), `nobody` (RHEL/CentOS/AlmaLinux OLS), `www-data`, `nginx`, `apache`.
 */
export async function detectSiteOwnerAndGroup(
  executor: RemoteExecutorService,
  rootPath: string,
): Promise<{ owner: string | null; webGroup: string }> {
  const root = rootPath.replace(/\/+$/, "");
  const parentDir = root.replace(/\/[^/]+$/, "");

  let owner: string | null = null;

  // 1. Parent dir stat
  const parentStat = await executor
    .execute(`stat -c '%U' ${shellQuote(parentDir)} 2>/dev/null`)
    .catch(() => ({ code: 1, stdout: "", stderr: "" }));
  if (
    parentStat.code === 0 &&
    parentStat.stdout.trim() &&
    parentStat.stdout.trim() !== "root" &&
    /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(parentStat.stdout.trim())
  ) {
    owner = parentStat.stdout.trim();
  }

  // 2. Docroot stat
  if (!owner) {
    const selfStat = await executor
      .execute(`stat -c '%U' ${shellQuote(root)} 2>/dev/null`)
      .catch(() => ({ code: 1, stdout: "", stderr: "" }));
    if (
      selfStat.code === 0 &&
      selfStat.stdout.trim() &&
      selfStat.stdout.trim() !== "root" &&
      /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(selfStat.stdout.trim())
    ) {
      owner = selfStat.stdout.trim();
    }
  }

  // 3. /home/<candidate>/... path extraction and system account verification
  if (!owner) {
    const match = root.match(/\/home\/([^\/]+)/);
    if (match && /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(match[1])) {
      const cand = match[1];
      const checkUser = await executor
        .execute(`id -u ${shellQuote(cand)} 2>/dev/null`)
        .catch(() => ({ code: 1, stdout: "", stderr: "" }));
      if (checkUser.code === 0) {
        owner = cand;
      }
    }
  }

  // 4. Inner non-root files
  if (!owner) {
    const innerStat = await executor
      .execute(
        `find ${shellQuote(root)} -maxdepth 3 ! -user root -printf '%u\\n' 2>/dev/null | head -1`,
      )
      .catch(() => ({ code: 1, stdout: "", stderr: "" }));
    const cand = innerStat.stdout.trim();
    if (
      innerStat.code === 0 &&
      cand &&
      cand !== "root" &&
      /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(cand)
    ) {
      owner = cand;
    }
  }

  // 5. System web user fallback (www-data, nginx, apache)
  if (!owner) {
    const fallbackCheck = await executor
      .execute(
        `for u in www-data nginx apache; do if id -u "$u" >/dev/null 2>&1; then echo "$u"; exit 0; fi; done; echo ""`,
      )
      .catch(() => ({ code: 1, stdout: "", stderr: "" }));
    const cand = fallbackCheck.stdout.trim();
    if (cand) {
      owner = cand;
    }
  }

  // 6. Detect web group (prefer OLS nogroup on LiteSpeed hosts; otherwise match active PHP/web worker group)
  let webGroup = owner || "nogroup";
  const groupCheck = await executor
    .execute(
      `if [ -d /usr/local/lsws ]; then for g in nogroup nobody www-data nginx apache; do if getent group "$g" >/dev/null 2>&1; then echo "$g"; exit 0; fi; done; else wp_proc_grp=$( (ps -eo user:32,group:32,comm 2>/dev/null || ps -o user,group,comm 2>/dev/null) | awk '$1 != "root" && $1 != "USER" && $3 ~ /^(\\{?php-fpm|lsphp|litespeed|apache2|httpd)/ {print $2; exit}'); if [ -n "$wp_proc_grp" ] && getent group "$wp_proc_grp" >/dev/null 2>&1; then echo "$wp_proc_grp"; exit 0; fi; for g in www-data nginx apache nobody nogroup; do if getent group "$g" >/dev/null 2>&1; then echo "$g"; exit 0; fi; done; fi; echo ${shellQuote(owner || "root")}`,
    )
    .catch(() => ({ code: 1, stdout: "", stderr: "" }));
  const groupCand = groupCheck.stdout.trim();
  if (groupCand) {
    webGroup = groupCand;
  }

  return { owner, webGroup };
}

/**
 * Fix CyberPanel and standard WordPress file ownership & permissions on a remote docroot.
 *
 * Enforces:
 *   - The docroot folder itself  →  owner:webGroup  mode 750  (drwxr-x---)
 *   - All subdirectories         →  owner:owner     mode 755  (drwxr-xr-x)
 *   - All regular files          →  owner:owner     mode 644  (-rw-r--r--)
 *   - Sensitive configs          →  owner:webGroup  mode 440  (-r--r-----)
 *   - Uploads / Cache folders    →  owner:owner     mode 755  (drwxr-xr-x)
 */
export interface ScopedOwnershipOptions {
  excludePaths?: string[];
  preserveExecutable?: boolean;
  preservePrivateFiles?: boolean;
}

function buildFindPruneClause(root: string, excludePaths: string[]): string {
  const cleaned = Array.from(
    new Set(
      excludePaths
        .map((p) => p.trim().replace(/^\/+/, "").replace(/\/+$/, ""))
        .filter((p) => p.length > 0 && !p.includes("..") && !p.includes("*")),
    ),
  );
  if (cleaned.length === 0) return "";
  const conditions = cleaned.map(
    (rel) => `-path ${shellQuote(`${root}/${rel}`)}`,
  );
  return `\\( ${conditions.join(" -o ")} \\) -prune -o`;
}

function isSubPathExcluded(
  candidatePath: string,
  root: string,
  excludePaths: string[],
): boolean {
  const rel = candidatePath.startsWith(`${root}/`)
    ? candidatePath.slice(root.length + 1)
    : candidatePath;
  return excludePaths.some((rawRule) => {
    const rule = rawRule.trim().replace(/^\/+/, "").replace(/\/+$/, "");
    if (!rule) return false;
    return rel === rule || rel.startsWith(`${rule}/`);
  });
}

export async function fixCyberPanelOwnership(
  executor: RemoteExecutorService,
  rootPath: string,
  tracker?: StepTracker,
  options?: ScopedOwnershipOptions,
): Promise<{ owner: string | null; webGroup: string }> {
  const root = rootPath.replace(/\/+$/, "");
  const excludePaths = options?.excludePaths ?? [];
  const isScoped =
    excludePaths.length > 0 ||
    Boolean(options?.preserveExecutable) ||
    Boolean(options?.preservePrivateFiles);
  const prunePrefix = buildFindPruneClause(root, excludePaths);
  const scopedFilter = prunePrefix ? `${prunePrefix} ` : "";

  const log = async (
    step: string,
    level: "info" | "warn",
    detail?: string,
  ): Promise<void> => {
    if (tracker) {
      await tracker.track({ step, level, detail }).catch(() => undefined);
    }
  };

  const { owner, webGroup } = await detectSiteOwnerAndGroup(executor, root);

  if (!owner) {
    await log(
      "Could not detect site owner — applying safe standard permissions (755/644/750)",
      "warn",
      `root=${root}`,
    );
  } else {
    await log(
      `Fixing ownership & permissions: ${owner}:${owner} (${isScoped ? "scoped" : "recursive"}), ${owner}:${webGroup} on docroot (750)`,
      "info",
      root,
    );
  }

  // Step 0 — unlock immutable attributes & make writable before changing perms
  // When scoped exclusions are requested, never strip immutable bits or chmod excluded paths (#86).
  if (!isScoped) {
    await executor
      .execute(
        `chattr -R -i -a ${shellQuote(root)} 2>/dev/null || true; chmod -R u+w ${shellQuote(root)} 2>/dev/null || true`,
      )
      .catch(() => {});
  }

  // Step 1 — standard directory modes (755) and file modes (preserving +x and private modes when scoped)
  const dirCmd = `find ${shellQuote(root)} ${scopedFilter}-type d -exec chmod 755 {} + 2>/dev/null`;
  let fileCmd: string;
  if (options?.preserveExecutable && options?.preservePrivateFiles) {
    fileCmd =
      `find ${shellQuote(root)} ${scopedFilter}-type f -perm /111 -exec chmod 755 {} + 2>/dev/null; ` +
      `find ${shellQuote(root)} ${scopedFilter}-type f ! -perm /111 -perm /077 -exec chmod 644 {} + 2>/dev/null`;
  } else if (options?.preserveExecutable) {
    fileCmd =
      `find ${shellQuote(root)} ${scopedFilter}-type f -perm /111 -exec chmod 755 {} + 2>/dev/null; ` +
      `find ${shellQuote(root)} ${scopedFilter}-type f ! -perm /111 -exec chmod 644 {} + 2>/dev/null`;
  } else if (options?.preservePrivateFiles) {
    fileCmd = `find ${shellQuote(root)} ${scopedFilter}-type f -perm /077 -exec chmod 644 {} + 2>/dev/null`;
  } else {
    fileCmd = `find ${shellQuote(root)} ${scopedFilter}-type f -exec chmod 644 {} + 2>/dev/null`;
  }
  await executor.execute(`${dirCmd}; ${fileCmd}`).catch(() => {});

  if (owner) {
    // Step 2 — inner files & dirs: owner:owner
    const chownCmd = excludePaths.length > 0
      ? `find ${shellQuote(root)} ${scopedFilter}-exec chown ${shellQuote(`${owner}:${owner}`)} {} +`
      : `chown -R ${shellQuote(`${owner}:${owner}`)} ${shellQuote(root)}`;
    await executor.execute(chownCmd).catch(async (e: unknown) => {
      await log(
        "chown failed — inner files may have wrong ownership",
        "warn",
        e instanceof Error ? e.message : String(e),
      );
    });

    // Step 3 — docroot folder itself: owner:webGroup (non-recursive override for OLS/Nginx traversal)
    await executor
      .execute(`chown ${shellQuote(`${owner}:${webGroup}`)} ${shellQuote(root)}`)
      .catch(async (e: unknown) => {
        await log(
          `chown ${owner}:${webGroup} on docroot failed`,
          "warn",
          e instanceof Error ? e.message : String(e),
        );
      });
  }

  // Step 4 — enforce drwxr-x--- (750) on the docroot
  await executor
    .execute(`chmod 750 ${shellQuote(root)}`)
    .catch(async (e: unknown) => {
      await log(
        "chmod 750 on docroot failed",
        "warn",
        e instanceof Error ? e.message : String(e),
      );
    });

  // Step 5 — secure sensitive configuration files (chmod 440, owner:webGroup) unless excluded (#86)
  const sensitiveFiles = [
    `${root}/wp-config.php`,
    `${root}/web/wp-config.php`,
    `${root}/.env`,
    `${root}/web/.env`,
    `${root}/.env.local`,
    `${root}/web/.env.local`,
    `${root}/config/application.php`,
  ];
  for (const file of sensitiveFiles) {
    if (excludePaths.length > 0 && isSubPathExcluded(file, root, excludePaths)) {
      continue;
    }
    if (owner) {
      await executor
        .execute(
          `[ -f ${shellQuote(file)} ] && chown ${shellQuote(`${owner}:${webGroup}`)} ${shellQuote(file)} 2>/dev/null || true`,
        )
        .catch(() => {});
    }
    await executor
      .execute(
        `[ -f ${shellQuote(file)} ] && chmod 440 ${shellQuote(file)} 2>/dev/null || true`,
      )
      .catch(() => {});
  }

  // Step 6 — ensure uploads & cache folders are writable (755, owner:owner) unless excluded (#86)
  const writableDirs = [
    `${root}/wp-content/uploads`,
    `${root}/web/app/uploads`,
    `${root}/wp-content/cache`,
    `${root}/web/app/cache`,
    `${root}/storage`,
  ];
  for (const dir of writableDirs) {
    if (excludePaths.length > 0 && isSubPathExcluded(dir, root, excludePaths)) {
      continue;
    }
    await executor
      .execute(
        `[ -d ${shellQuote(dir)} ] && chmod 755 ${shellQuote(dir)} 2>/dev/null || true`,
      )
      .catch(() => {});
    if (owner) {
      await executor
        .execute(
          `[ -d ${shellQuote(dir)} ] && chown -R ${shellQuote(`${owner}:${owner}`)} ${shellQuote(dir)} 2>/dev/null || true`,
        )
        .catch(() => {});
    }
  }

  await log(
    owner
      ? `Ownership & permissions secured: ${owner}:${webGroup} (750) on docroot, ${owner}:${owner} (755/644) on contents, 440 on configs`
      : `Permissions secured: 750 on docroot, 755/644 on contents, 440 on configs`,
    "info",
  );

  return { owner, webGroup };
}

export type PhpExtensionRequirement = "json" | "mysqli";

/**
 * Discover OpenLiteSpeed/CyberPanel lsphp candidates in preference order:
 * 1. Site's vhost.conf configured lsphp version (prefer CLI `bin/php` over `bin/lsphp`)
 * 2. Highest installed `/usr/local/lsws/lsphpXX/bin/php`
 */
async function discoverSiteLsphpCandidates(
  executor: RemoteExecutorService,
  wpPath: string,
): Promise<string[]> {
  const candidates: string[] = [];

  try {
    let domain: string | null = null;
    const match = wpPath.match(/\/home\/([^\/]+)\/public_html/);
    if (match) {
      domain = match[1];
    } else {
      const parts = wpPath.split("/");
      const idx = parts.indexOf("public_html");
      if (idx > 0) {
        domain = parts[idx - 1];
      }
    }

    if (domain) {
      const vhostConfigPath = `/usr/local/lsws/conf/vhosts/${domain}/vhost.conf`;
      const vhostResult = await executor.execute(
        `grep -oE '/usr/local/lsws/lsphp[0-9]+/bin/(ls)?php' ${shellQuote(vhostConfigPath)} 2>/dev/null | head -1`,
      );
      const vhostPhp = vhostResult.stdout.trim();
      if (
        vhostPhp &&
        /^\/usr\/local\/lsws\/lsphp\d+\/bin\/(ls)?php$/.test(vhostPhp)
      ) {
        const cliPhp = vhostPhp.replace(/\/bin\/lsphp$/, "/bin/php");
        const checkResult = await executor.execute(
          `[ -f ${shellQuote(cliPhp)} ] && echo yes || echo no`,
        );
        if (checkResult.stdout.trim() === "yes") {
          candidates.push(cliPhp);
        }
        if (vhostPhp !== cliPhp) {
          const checkOrigResult = await executor.execute(
            `[ -f ${shellQuote(vhostPhp)} ] && echo yes || echo no`,
          );
          if (checkOrigResult.stdout.trim() === "yes") {
            candidates.push(vhostPhp);
          }
        }
      }
    }
  } catch {
    // Ignore and fallback
  }

  try {
    const lsphpResult = await executor.execute(
      `ls /usr/local/lsws/lsphp*/bin/php 2>/dev/null | sort -V | tail -1`,
    );
    const bin = lsphpResult.stdout.trim();
    if (
      bin &&
      /^\/usr\/local\/lsws\/lsphp\d+\/bin\/php$/.test(bin) &&
      !candidates.includes(bin)
    ) {
      candidates.push(bin);
    }
  } catch {
    // lsphp not found — fall through
  }

  return candidates;
}

/**
 * Resolve a verified PHP CLI interpreter on the remote host that satisfies
 * PHP >= 7.0 and all requested extensions (e.g. `json`, `mysqli`/`pdo_mysql`).
 * Prefers the site's configured OLS/CyberPanel lsphp binary before system PHP.
 */
export async function resolveSitePhpBinary(
  executor: RemoteExecutorService,
  docroot: string,
  requiredExtensions: PhpExtensionRequirement[] = ["json"],
): Promise<string> {
  const candidates = await discoverSiteLsphpCandidates(executor, docroot);

  try {
    const cmdWhich = await executor.execute("command -v php 2>/dev/null");
    const sysPhp = cmdWhich.stdout.trim();
    if (
      sysPhp &&
      /^\/[a-zA-Z0-9_.\/-]+$/.test(sysPhp) &&
      !candidates.includes(sysPhp)
    ) {
      const check = await executor.execute(
        `[ -x ${shellQuote(sysPhp)} ] && echo yes || echo no`,
      );
      if (check.stdout.trim() === "yes") {
        candidates.push(sysPhp);
      }
    }
  } catch {
    // ignore
  }

  for (const fallback of ["/usr/bin/php", "/usr/local/bin/php"]) {
    if (!candidates.includes(fallback)) {
      try {
        const check = await executor.execute(
          `[ -x ${shellQuote(fallback)} ] && echo yes || echo no`,
        );
        if (check.stdout.trim() === "yes") {
          candidates.push(fallback);
        }
      } catch {
        // ignore
      }
    }
  }

  const checks = ["PHP_VERSION_ID >= 70000"];
  if (requiredExtensions.includes("json")) {
    checks.push("extension_loaded('json')");
  }
  if (requiredExtensions.includes("mysqli")) {
    checks.push("(extension_loaded('mysqli') || extension_loaded('pdo_mysql'))");
  }
  const probeExpr = `exit((${checks.join(" && ")}) ? 0 : 1);`;

  for (const bin of candidates) {
    try {
      const res = await executor.execute(
        `${shellQuote(bin)} -r ${shellQuote(probeExpr)} >/dev/null 2>&1`,
      );
      if (res.code === 0) {
        return bin;
      }
    } catch {
      // probe next candidate
    }
  }

  throw new Error(
    `No supported PHP interpreter found for ${docroot} (required PHP >= 7.0 with extensions: ${requiredExtensions.join(", ")})`,
  );
}

/**
 * Resolve the WordPress core directory for WP-CLI `--path` across both standard
 * and Bedrock layouts (`{root}/web/wp`, `{root}/wp`, or `{root}`).
 */
export async function resolveWpCorePath(
  executor: RemoteExecutorService,
  rootPath: string,
): Promise<string> {
  const cleanRoot = rootPath.replace(/\/+$/, "");
  const check = await executor.execute(
    `[ -d ${shellQuote(cleanRoot + "/web/wp")} ] && echo bedrock || ([ -d ${shellQuote(cleanRoot + "/wp")} ] && echo bedrock_docroot || echo standard)`,
    { timeout: 10_000 },
  );
  const layout = check.stdout.trim();
  if (layout === "bedrock") return `${cleanRoot}/web/wp`;
  if (layout === "bedrock_docroot") return `${cleanRoot}/wp`;
  return cleanRoot;
}

/**
 * Detect the owner of a WordPress installation directory and return the
 * appropriate WP-CLI invocation prefix.
 *
 * On CyberPanel (and similar panel stacks) each site runs under its own Linux
 * user whose PHP-FPM pool has all required extensions (mysqli, etc.). Root's
 * CLI PHP (/usr/bin/php) is often a minimal build that lacks those extensions,
 * causing WP-CLI to fail with "missing MySQL extension" when invoked as root.
 *
 * Returns:
 *   Non-root owner → `{ prefix: 'sudo -u <owner>', allowRootFlag: '' }` (or empty prefix when already running as that owner)
 *   Root-owned or stat failure → `{ prefix: '', allowRootFlag: '--allow-root' }`
 *   CyberPanel/OLS host → `lsphpBin` = lowest-version lsphp path with mysqli,
 *                          `wpBin`    = absolute path to wp phar/binary.
 *   When both are set, callers should invoke: `${prefix} ${lsphpBin} ${wpBin} args`
 *   to bypass the phar shebang entirely. If only `lsphpBin` is set (wp not found
 *   in PATH), fall back to `env WP_CLI_PHP=${lsphpBin} wp`.
 */
export async function buildWpCliPrefix(
  executor: RemoteExecutorService,
  wpPath: string,
): Promise<{
  prefix: string;
  allowRootFlag: string;
  lsphpBin: string | null;
  wpBin: string | null;
}> {
  let prefix = "";
  let allowRootFlag = "--allow-root";
  try {
    let owner: string | null = null;
    const r = await executor.execute(
      `stat -c '%U' ${shellQuote(wpPath)} 2>/dev/null`,
    );
    const statOwner = r.stdout.trim();
    if (
      statOwner &&
      statOwner !== "root" &&
      /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(statOwner)
    ) {
      owner = statOwner;
    } else {
      const detected = await detectSiteOwnerAndGroup(executor, wpPath);
      if (detected.owner && detected.owner !== "root") {
        owner = detected.owner;
      }
    }

    if (owner) {
      const currentUserRes = await executor
        .execute("id -u && id -un")
        .catch(() => ({ code: 1, stdout: "", stderr: "" }));
      const [uidLine, unameLine] = currentUserRes.stdout
        .trim()
        .split(/\r?\n/)
        .map((l) => l.trim());
      if (/^\d+$/.test(uidLine ?? "") && uidLine !== "0") {
        if (unameLine === owner) {
          allowRootFlag = "";
        }
      } else {
        const sudoCheck = await executor
          .execute("command -v sudo >/dev/null 2>&1 || echo no")
          .catch(() => ({ code: 1, stdout: "no", stderr: "" }));
        if (sudoCheck.stdout.trim() !== "no") {
          prefix = `sudo -u ${owner}`;
          allowRootFlag = "";
        }
      }
    }
  } catch {
    // detection failed — proceed with --allow-root
  }

  // Detect LiteSpeed PHP binary and WP-CLI path for direct phar invocation.
  // On CyberPanel, system PHP (/usr/bin/php) often lacks mysqli; lsphpXX does not.
  // When wp is installed as a PHP Phar (common on CyberPanel), WP_CLI_PHP env var
  // is silently ignored because the Phar shebang (#!/usr/bin/env php) is hardcoded.
  // The only reliable fix is to call:  lsphpXX /path/to/wp.phar args
  const lsphpCandidates = await discoverSiteLsphpCandidates(executor, wpPath);
  const lsphpBin: string | null = lsphpCandidates[0] ?? null;
  let wpBin: string | null = null;

  try {
    const wpResult = await executor.execute(`which wp 2>/dev/null`);
    const bin = wpResult.stdout.trim();
    // Strict path validation — only absolute paths, no metacharacters
    if (bin && /^\/[a-zA-Z0-9_.\/-]+$/.test(bin)) {
      wpBin = bin;
    }
  } catch {
    // wp not in PATH — fallback to checking common paths
  }

  if (!wpBin) {
    const cleanWpPath = wpPath.replace(/\/+$/, "");
    const parentWpPath = dirname(cleanWpPath);
    const grandParentWpPath = dirname(parentWpPath);
    const candidateBins = Array.from(
      new Set([
        "/usr/local/bin/wp",
        "/usr/bin/wp",
        `${cleanWpPath}/vendor/bin/wp`,
        `${parentWpPath}/vendor/bin/wp`,
        `${grandParentWpPath}/vendor/bin/wp`,
      ]),
    );
    for (const path of candidateBins) {
      if (!/^\/[a-zA-Z0-9_.\/-]+$/.test(path)) continue;
      try {
        const check = await executor.execute(
          `[ -x ${shellQuote(path)} ] && echo yes || echo no`,
        );
        if (check.stdout.trim() === "yes") {
          wpBin = path;
          break;
        }
      } catch {
        // ignore
      }
    }
  }

  return { prefix, allowRootFlag, lsphpBin, wpBin };
}

/**
 * Create a temporary MySQL client config file on the remote host for secure password handling.
 * Returns the remote path to the created file.
 */
export async function createRemoteMyCnf(
  executor: RemoteExecutorService,
  creds: { dbUser: string; dbPassword?: string; dbHost: string; dbName?: string },
  jobId: string | number,
  prefix = "forge",
  options: { includeDatabase?: boolean } = {},
): Promise<string> {
  // Housekeeping: clean any orphaned cnf files older than 60 minutes
  await executor.execute(`find /tmp -name "${prefix}_mycnf_*.cnf" -mmin +60 -delete 2>/dev/null || true`).catch(() => {});

  const rand = randomBytes(16).toString("hex");
  const remotePath = `/tmp/${prefix}_mycnf_${jobId}_${rand}.cnf`;
  const lines = buildMysqlClientCnfLines({
    dbUser: creds.dbUser,
    dbPassword: creds.dbPassword,
    dbHost: creds.dbHost,
    dbName: options.includeDatabase !== false ? creds.dbName : undefined,
  });
  const content = lines.join("\n") + "\n";
  await executor.pushFile({
    remotePath,
    content: Buffer.from(content),
  });
  await executor.execute(`chmod 600 ${shellQuote(remotePath)}`);
  return remotePath;
}

/**
 * Delete a temporary MySQL config file on the remote host.
 */
export async function cleanupRemoteMyCnf(
  executor: RemoteExecutorService,
  remotePath: string,
): Promise<void> {
  await executor.execute(`rm -f ${shellQuote(remotePath)}`).catch(() => {});
}

/**
 * Build a mysql/mysqldump CLI command isolated from the remote user's ~/.my.cnf
 * (e.g. /root/.my.cnf on CyberPanel hosts) so invalid credentials cannot be
 * masked by ambient root option files while still honoring /etc/my.cnf defaults.
 */
export function buildMysqlCliCommand(
  binary: "mysql" | "mysqldump",
  mycnfPath: string,
  args: string,
): string {
  const trimmedArgs = args.trim();
  return `HOME=/nonexistent ${binary} --defaults-extra-file=${shellQuote(mycnfPath)}${trimmedArgs ? ` ${trimmedArgs}` : ""}`;
}

/**
 * Verify MySQL credentials against the remote database host in isolation from
 * /root/.my.cnf. When `requireDatabase` is false, validates authentication only
 * (safe before target DB creation during sync:clone).
 */
export async function verifyRemoteMysqlAuth(
  executor: Pick<RemoteExecutorService, "execute" | "pushFile">,
  creds: { dbUser: string; dbPassword?: string; dbHost: string; dbName?: string },
  jobId: string | number,
  prefix = "forge_auth",
  options: { requireDatabase?: boolean } = {},
): Promise<{ ok: boolean; error?: string }> {
  const requireDatabase = Boolean(options.requireDatabase && creds.dbName);
  const mycnf = await createRemoteMyCnf(
    executor as RemoteExecutorService,
    creds,
    jobId,
    prefix,
    { includeDatabase: requireDatabase },
  );
  try {
    const dbArg = requireDatabase && creds.dbName ? `${shellQuote(creds.dbName)} ` : "";
    const result = await executor.execute(
      buildMysqlCliCommand("mysql", mycnf, `${dbArg}-sN -e 'SELECT 1'`),
      { timeout: 15_000 },
    );
    if (result.code === 0) {
      return { ok: true };
    }
    return {
      ok: false,
      error: (result.stderr || result.stdout || `exit ${result.code}`).trim(),
    };
  } finally {
    await cleanupRemoteMyCnf(executor as RemoteExecutorService, mycnf);
  }
}

/**
 * Validate that a table name contains only safe characters to prevent shell/SQL injection.
 */
export function isValidTableName(tableName: string): boolean {
  return /^[A-Za-z0-9_$]+$/.test(tableName);
}

/**
 * Filter and normalize a list of table names to ensure they are safe for SQL and shell commands.
 */
export function sanitizeTableList(tables: string[]): string[] {
  const seen = new Set<string>();
  const safe: string[] = [];
  for (const raw of tables) {
    const table = raw.trim();
    if (isValidTableName(table) && !seen.has(table)) {
      seen.add(table);
      safe.push(table);
    }
  }
  return safe;
}

/**
 * Push a local helper script from the scripts directory to the remote server.
 */
export async function pushRemoteScript(
  executor: RemoteExecutorService,
  localScriptPath: string,
  remoteScriptPath: string,
): Promise<void> {
  const content = await readFile(localScriptPath);
  await executor.pushFile({
    remotePath: remoteScriptPath,
    content,
  });
}

/**
 * Builder for constructing WP-CLI commands safely with paths, permissions, and panel-specific PHP overrides.
 */
export class WpCliBuilder {
  constructor(
    public readonly prefix: string,
    public readonly allowRootFlag: string,
    public readonly lsphpBin: string | null,
    public readonly wpBin: string | null,
    private readonly rootPath: string,
  ) {}

  static async create(
    executor: RemoteExecutorService,
    rootPath: string,
  ): Promise<WpCliBuilder> {
    const info = await buildWpCliPrefix(executor, rootPath);
    return new WpCliBuilder(
      info.prefix,
      info.allowRootFlag,
      info.lsphpBin,
      info.wpBin,
      rootPath,
    );
  }

  buildCommand(args: string): string {
    const isShellWrapper = Boolean(this.wpBin?.endsWith("/vendor/bin/wp"));
    let phpAndWp: string;
    if (this.lsphpBin && this.wpBin) {
      phpAndWp = isShellWrapper
        ? `env WP_CLI_PHP=${shellQuote(this.lsphpBin)} ${shellQuote(this.wpBin)}`
        : `${shellQuote(this.lsphpBin)} ${shellQuote(this.wpBin)}`;
    } else if (this.lsphpBin) {
      phpAndWp = `env WP_CLI_PHP=${shellQuote(this.lsphpBin)} wp`;
    } else {
      phpAndWp = this.wpBin ? shellQuote(this.wpBin) : "wp";
    }

    let finalArgs = args.trim();
    if (!finalArgs.includes("--path=")) {
      finalArgs += ` --path=${shellQuote(this.rootPath)}`;
    }

    const parts = [this.prefix, phpAndWp, finalArgs, this.allowRootFlag].filter(
      Boolean,
    );

    return parts.join(" ") + " 2>&1";
  }

  buildCdCommand(args: string): string {
    const wp = this.wpBin ? shellQuote(this.wpBin) : "wp";
    const parts = [wp, args.trim(), this.allowRootFlag].filter(Boolean);
    return `cd ${shellQuote(this.rootPath)} && ${parts.join(" ")} 2>&1`;
  }
}

/**
 * Builder for constructing composer-manager commands with docroot and action parameters.
 */
export class ComposerCommandBuilder {
  private readonly phpCmd: string;

  constructor(
    private readonly scriptPath: string,
    private readonly docroot: string,
    lsphpBin: string | null = null,
  ) {
    this.phpCmd = lsphpBin ? shellQuote(lsphpBin) : "php";
  }

  build(
    action: string,
    options: { package?: string; version?: string; constraint?: string } = {},
  ): string {
    let cmd = `${this.phpCmd} ${shellQuote(this.scriptPath)} --docroot=${shellQuote(this.docroot)} --action=${shellQuote(action)}`;
    if (options.package) {
      cmd += ` --package=${shellQuote(options.package)}`;
    }
    if (options.version) {
      cmd += ` --version=${shellQuote(options.version)}`;
    }
    if (options.constraint) {
      cmd += ` --constraint=${shellQuote(options.constraint)}`;
    }
    return cmd;
  }
}
