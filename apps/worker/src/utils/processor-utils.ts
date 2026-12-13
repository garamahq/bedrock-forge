import { RemoteExecutorService } from "@bedrock-forge/remote-executor";
import {
  buildMysqlClientCnfLines,
  shellQuote,
  detectSiteOwnerAndGroup,
  discoverSiteLsphpCandidates,
  resolveSitePhpBinary,
  resolveBestEffortPhpBinary,
  resolveWpCorePath,
  buildWpCliPrefix,
  WpCliBuilder,
  ComposerCommandBuilder,
  type PhpExtensionRequirement,
} from "@bedrock-forge/shared";
import { StepTracker } from "../services/step-tracker";
import { readFile } from "fs/promises";
import { randomBytes } from "crypto";

export {
  shellQuote,
  detectSiteOwnerAndGroup,
  discoverSiteLsphpCandidates,
  resolveSitePhpBinary,
  resolveBestEffortPhpBinary,
  resolveWpCorePath,
  buildWpCliPrefix,
  WpCliBuilder,
  ComposerCommandBuilder,
};
export type { PhpExtensionRequirement };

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
export const MYSQLDUMP_COMPAT_FLAGS =
  "$(mysqldump --help 2>&1 | grep -q -- '--no-tablespaces' && echo '--no-tablespaces') $(mysqldump --help 2>&1 | grep -q -- '--set-gtid-purged' && echo '--set-gtid-purged=OFF')";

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
 * Returns true if Composer output shows any package or lockfile mutations occurred.
 * Used during failure rollback to decide whether `--skip-install=1` is safe.
 */
export function didComposerMutatePackages(output: string): boolean {
  return /Package operations:\s*[1-9]|Writing lock file|Upgrading |Installing |Removing /i.test(
    output,
  );
}
