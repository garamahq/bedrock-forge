function posixDirname(pathStr: string): string {
  const clean = pathStr.replace(/\/+$/, "");
  const idx = clean.lastIndexOf("/");
  if (idx <= 0) return idx === 0 ? "/" : ".";
  return clean.slice(0, idx);
}

export interface RemoteCommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface RemoteCommandExecutor {
  execute(
    command: string,
    options?: { timeout?: number },
  ): Promise<RemoteCommandResult>;
}

/**
 * Wrap a string in single quotes for safe shell embedding.
 * Single quotes inside the value are escaped as: ' -> '\''
 */
export function shellQuote(value: string): string {
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

export type PhpExtensionRequirement = "json" | "mysqli" | "curl" | "zip";

/**
 * Detect the Unix user and web server group for a WordPress docroot.
 *
 * Owner Detection Strategies:
 * 1. stat parent directory (e.g. /home/<domain>)
 * 2. stat docroot itself
 * 3. extract candidate user from /home/<user>/... path and check `id -u <user>`
 * 4. stat inner files (e.g. wp-content/uploads or any non-root file)
 * 5. fallback to common web server users (www-data, nginx, apache) if present
 */
export async function detectSiteOwnerAndGroup(
  executor: RemoteCommandExecutor,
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
    const match = root.match(/\/home\/([^/]+)/);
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

  // 6. Detect web group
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
 * Discover OpenLiteSpeed/CyberPanel lsphp candidates in preference order:
 * 1. Site's vhost.conf configured lsphp version (prefer CLI `bin/php` over `bin/lsphp`)
 * 2. Installed `/usr/local/lsws/lsphpXX/bin/php` (preferring mature 8.4/8.3/8.2/8.1/8.0/7.x before 8.5+ when vhost.conf didn't pin 8.5+)
 */
export async function discoverSiteLsphpCandidates(
  executor: RemoteCommandExecutor,
  wpPath: string,
): Promise<string[]> {
  const candidates: string[] = [];

  try {
    let domain: string | null = null;
    const match = wpPath.match(/\/home\/([^/]+)\/public_html/);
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
      `ls /usr/local/lsws/lsphp*/bin/php 2>/dev/null | sort -Vr`,
    );
    const parsed = lsphpResult.stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((bin) => /^\/usr\/local\/lsws\/lsphp\d+\/bin\/php$/.test(bin));

    // Avoid jumping straight to lsphp85+ over stable 8.0-8.4 when vhost.conf was absent.
    const stableBins: string[] = [];
    const bleedingEdgeBins: string[] = [];
    for (const bin of parsed) {
      const verMatch = bin.match(/\/lsphp(\d+)\//);
      const verNum = verMatch ? Number(verMatch[1]) : 0;
      if (verNum >= 85) {
        bleedingEdgeBins.push(bin);
      } else {
        stableBins.push(bin);
      }
    }

    for (const bin of [...stableBins, ...bleedingEdgeBins]) {
      if (!candidates.includes(bin)) {
        candidates.push(bin);
      }
    }
  } catch {
    // lsphp not found — fall through
  }

  return candidates;
}

/**
 * Resolve a verified PHP CLI interpreter on the remote host that satisfies
 * PHP >= 7.0 and all requested extensions (e.g. `json`, `mysqli`/`pdo_mysql`, `curl`, `zip`).
 * Prefers the site's configured OLS/CyberPanel lsphp binary before system PHP.
 */
export async function resolveSitePhpBinary(
  executor: RemoteCommandExecutor,
  docroot: string,
  requiredExtensions: PhpExtensionRequirement[] = ["json"],
): Promise<string> {
  const candidates = await discoverSiteLsphpCandidates(executor, docroot);

  try {
    const cmdWhich = await executor.execute("command -v php 2>/dev/null");
    const sysPhp = cmdWhich.stdout.trim();
    if (
      sysPhp &&
      /^\/[a-zA-Z0-9_./-]+$/.test(sysPhp) &&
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
  if (requiredExtensions.includes("curl")) {
    checks.push("extension_loaded('curl')");
  }
  if (requiredExtensions.includes("zip")) {
    checks.push("extension_loaded('zip')");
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
 * Best-effort PHP resolver for read-only/sync API operations: returns verified site PHP
 * if available, or falls back to discovered `lsphp` / bare `"php"`.
 */
export async function resolveBestEffortPhpBinary(
  executor: RemoteCommandExecutor,
  docroot: string,
  requiredExtensions: PhpExtensionRequirement[] = ["json"],
): Promise<string> {
  try {
    return await resolveSitePhpBinary(executor, docroot, requiredExtensions);
  } catch {
    const lsphp = await discoverSiteLsphpCandidates(executor, docroot).catch(
      () => [] as string[],
    );
    return lsphp[0] ?? "php";
  }
}

/**
 * Resolve the WordPress core directory for WP-CLI `--path` across both standard
 * and Bedrock layouts (`{root}/web/wp`, `{root}/wp`, or `{root}`).
 */
export async function resolveWpCorePath(
  executor: RemoteCommandExecutor,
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
 * appropriate WP-CLI invocation prefix, lsphp binary, and wp binary path.
 */
export async function buildWpCliPrefix(
  executor: RemoteCommandExecutor,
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

  const lsphpCandidates = await discoverSiteLsphpCandidates(executor, wpPath);
  const lsphpBin: string | null = lsphpCandidates[0] ?? null;
  let wpBin: string | null = null;

  try {
    const wpResult = await executor.execute(`which wp 2>/dev/null`);
    const bin = wpResult.stdout.trim();
    if (bin && /^\/[a-zA-Z0-9_./-]+$/.test(bin)) {
      wpBin = bin;
    }
  } catch {
    // wp not in PATH — fallback to checking common paths
  }

  if (!wpBin) {
    const cleanWpPath = wpPath.replace(/\/+$/, "");
    const parentWpPath = posixDirname(cleanWpPath);
    const grandParentWpPath = posixDirname(parentWpPath);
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
      if (!/^\/[a-zA-Z0-9_./-]+$/.test(path)) continue;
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
    executor: RemoteCommandExecutor,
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
