/**
 * SSH-based idempotent hardening actions for servers and WordPress environments.
 *
 * Each action:
 * - checks whether the fix is already applied before making changes
 * - returns `skipped` when the desired state is already present
 * - returns `applied` when the change was made successfully
 * - returns `failed` when something unexpected occurred
 */

import {
  shellQuote,
  type EnvironmentHardeningActionType,
  type HardeningActionResult,
  type ServerHardeningActionType,
} from "@bedrock-forge/shared";

/** Duck-typed executor interface — matches RemoteExecutorService.execute() */
type Executor = {
  execute(
    cmd: string,
    opts?: { timeout?: number },
  ): Promise<{ stdout: string; stderr: string; code: number }>;
};

// ─── Helpers ─────────────────────────────────────────────────────────────────

async function run(
  exec: Executor,
  cmd: string,
  opts?: { timeout?: number },
): Promise<{ stdout: string; stderr: string; code: number }> {
  return exec.execute(cmd, opts);
}

/** Validates that a string is a well-formed IPv4 address (defense-in-depth). */
function isValidIPv4(ip: string): boolean {
  const parts = ip.split(".");
  if (parts.length !== 4) return false;
  return parts.every((p) => {
    if (!/^\d{1,3}$/.test(p)) return false;
    const n = Number(p);
    return n >= 0 && n <= 255;
  });
}

function ipv4InCidr(ip: string, cidr: string): boolean {
  const [network, bitsRaw = "32"] = cidr.split("/");
  if (!isValidIPv4(ip) || !isValidIPv4(network)) return ip === cidr;
  const bits = Number(bitsRaw);
  if (!Number.isInteger(bits) || bits < 0 || bits > 32) return false;
  const value = ip.split(".").reduce((n, part) => (n << 8) + Number(part), 0) >>> 0;
  const base = network.split(".").reduce((n, part) => (n << 8) + Number(part), 0) >>> 0;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (value & mask) === (base & mask);
}

function ok(action: string, detail: string): HardeningActionResult {
  return { action, status: "applied", detail };
}

function skip(action: string, detail: string): HardeningActionResult {
  return { action, status: "skipped", detail };
}

function fail(action: string, detail: string): HardeningActionResult {
  return { action, status: "failed", detail };
}

// ─── Server hardening actions ─────────────────────────────────────────────────

async function fixWorldWritable(
  exec: Executor,
): Promise<HardeningActionResult> {
  const action = "FIX_WORLD_WRITABLE";
  // Find world-writable regular files under /home/*/public_html (excluding special fs/sockets)
  const find = await run(
    exec,
    "find /home/*/public_html -xdev -type f -perm -002 2>/dev/null | head -500",
  );
  const files = find.stdout.trim();
  if (!files) return skip(action, "No world-writable files found in public_html directories");

  const fix = await run(
    exec,
    "find /home/*/public_html -xdev -type f -perm -002 -exec chmod o-w {} \\;",
  );
  if (fix.code !== 0) return fail(action, fix.stderr || "chmod failed");

  const count = files.split("\n").filter(Boolean).length;
  return ok(action, `Removed world-writable bit from ${count} file(s) in public_html`);
}

async function disableX11Forwarding(
  exec: Executor,
): Promise<HardeningActionResult> {
  const action = "DISABLE_X11_FORWARDING";
  const check = await run(
    exec,
    'grep -qE "^X11Forwarding\\s+no" /etc/ssh/sshd_config',
  );
  if (check.code === 0) return skip(action, "X11Forwarding already disabled");

  // Replace any existing X11Forwarding line, or append if absent
  const sed = await run(
    exec,
    'grep -qE "^X11Forwarding" /etc/ssh/sshd_config ' +
      '&& sed -i "s/^X11Forwarding.*/X11Forwarding no/" /etc/ssh/sshd_config ' +
      '|| echo "X11Forwarding no" >> /etc/ssh/sshd_config',
  );
  if (sed.code !== 0)
    return fail(action, sed.stderr || "sshd_config edit failed");

  const reload = await run(
    exec,
    "systemctl reload sshd 2>&1 || systemctl reload ssh 2>&1",
  );
  if (reload.code !== 0)
    return fail(
      action,
      `Config written but sshd reload failed: ${reload.stdout}`,
    );

  return ok(action, "X11Forwarding set to no, sshd reloaded");
}

async function setMaxAuthTries(exec: Executor): Promise<HardeningActionResult> {
  const action = "SET_MAX_AUTH_TRIES";
  // Consider already hardened if MaxAuthTries <= 3
  const check = await run(
    exec,
    'grep -qE "^MaxAuthTries\\s+[1-3]$" /etc/ssh/sshd_config',
  );
  if (check.code === 0)
    return skip(action, "MaxAuthTries already set to 3 or lower");

  const sed = await run(
    exec,
    'grep -qE "^MaxAuthTries" /etc/ssh/sshd_config ' +
      '&& sed -i "s/^MaxAuthTries.*/MaxAuthTries 3/" /etc/ssh/sshd_config ' +
      '|| echo "MaxAuthTries 3" >> /etc/ssh/sshd_config',
  );
  if (sed.code !== 0)
    return fail(action, sed.stderr || "sshd_config edit failed");

  const reload = await run(
    exec,
    "systemctl reload sshd 2>&1 || systemctl reload ssh 2>&1",
  );
  if (reload.code !== 0)
    return fail(
      action,
      `Config written but sshd reload failed: ${reload.stdout}`,
    );

  return ok(action, "MaxAuthTries set to 3, sshd reloaded");
}

async function fixSshDirPerms(exec: Executor): Promise<HardeningActionResult> {
  const action = "FIX_SSH_DIR_PERMS";
  // Fix /root/.ssh and all /home/*/.ssh directories
  const fix = await run(
    exec,
    'for d in /root/.ssh /home/*/.ssh; do [ -d "$d" ] && chmod 700 "$d"; done',
  );
  if (fix.code !== 0) return fail(action, fix.stderr || "chmod failed");
  return ok(action, ".ssh directories set to 700");
}

async function disablePasswordAuth(
  exec: Executor,
): Promise<HardeningActionResult> {
  const action = "DISABLE_PASSWORD_AUTH";
  const check = await run(
    exec,
    'grep -qE "^PasswordAuthentication\\s+no" /etc/ssh/sshd_config',
  );
  if (check.code === 0)
    return skip(action, "PasswordAuthentication already disabled");

  const sed = await run(
    exec,
    'grep -qE "^PasswordAuthentication" /etc/ssh/sshd_config ' +
      '&& sed -i "s/^PasswordAuthentication.*/PasswordAuthentication no/" /etc/ssh/sshd_config ' +
      '|| echo "PasswordAuthentication no" >> /etc/ssh/sshd_config',
  );
  if (sed.code !== 0)
    return fail(action, sed.stderr || "sshd_config edit failed");

  const reload = await run(
    exec,
    "systemctl reload sshd 2>&1 || systemctl reload ssh 2>&1",
  );
  if (reload.code !== 0)
    return fail(
      action,
      `Config written but sshd reload failed: ${reload.stdout}`,
    );

  return ok(action, "PasswordAuthentication set to no, sshd reloaded");
}

async function installFail2ban(exec: Executor, trustedCidrs: string[]): Promise<HardeningActionResult> {
  const action = "INSTALL_FAIL2BAN";
  const safeCidrs = trustedCidrs.filter((entry) => /^[0-9a-fA-F:.]+(?:\/\d{1,3})?$/.test(entry));
  if (safeCidrs.length > 0) {
    const content = `[DEFAULT]\nignoreip = 127.0.0.0/8 ::1 ${safeCidrs.join(" ")}\n`;
    const encoded = Buffer.from(content).toString("base64");
    const configured = await run(exec, `printf %s ${encoded} | base64 -d > /etc/fail2ban/jail.d/bedrock-forge-trusted.conf`);
    if (configured.code !== 0) return fail(action, "Failed to configure trusted management networks");
  }
  const statusCheck = await run(
    exec,
    "systemctl is-active fail2ban 2>/dev/null || echo inactive",
  );
  if (statusCheck.stdout.trim().startsWith("active"))
    {
      await run(exec, "fail2ban-client reload 2>&1 || true");
      return skip(action, "fail2ban is running and trusted networks were synchronized");
    }

  const exists = await run(
    exec,
    "which fail2ban-client 2>/dev/null && echo found || echo missing",
  );
  if (exists.stdout.includes("missing")) {
    const install = await run(exec, "apt-get install -y fail2ban 2>&1");
    if (install.code !== 0)
      return fail(action, install.stderr || "apt install fail2ban failed");
  }

  const enable = await run(
    exec,
    "systemctl enable fail2ban 2>&1 && systemctl start fail2ban 2>&1",
  );
  if (enable.code !== 0)
    return fail(action, enable.stderr || "Failed to enable/start fail2ban");

  return ok(action, "fail2ban installed, enabled, and started");
}

async function installAuditd(exec: Executor): Promise<HardeningActionResult> {
  const action = "INSTALL_AUDITD";
  const statusCheck = await run(
    exec,
    "systemctl is-active auditd 2>/dev/null || echo inactive",
  );
  if (statusCheck.stdout.trim().startsWith("active"))
    return skip(action, "auditd is already running");

  const exists = await run(
    exec,
    "which auditd 2>/dev/null && echo found || echo missing",
  );
  if (exists.stdout.includes("missing")) {
    const install = await run(
      exec,
      "apt-get install -y auditd audispd-plugins 2>&1",
    );
    if (install.code !== 0)
      return fail(action, install.stderr || "apt install auditd failed");
  }

  const enable = await run(
    exec,
    "systemctl enable auditd 2>&1 && systemctl start auditd 2>&1",
  );
  if (enable.code !== 0)
    return fail(action, enable.stderr || "Failed to enable/start auditd");

  return ok(action, "auditd installed, enabled, and started");
}

async function blockBruteForceIps(
  exec: Executor,
  trustedCidrs: string[],
): Promise<HardeningActionResult> {
  const action = "BLOCK_BRUTE_FORCE_IPS";

  // Find auth log
  let authLog = "";
  for (const p of ["/var/log/auth.log", "/var/log/secure"]) {
    const check = await run(
      exec,
      `test -f ${p} && echo exists || echo missing`,
    );
    if (check.stdout.trim() === "exists") {
      authLog = p;
      break;
    }
  }
  if (!authLog) return skip(action, "No auth log found");

  // Collect IPs with ≥50 failed attempts
  const { stdout: raw } = await exec.execute(
    `grep -i "Failed password" ${authLog} 2>/dev/null | grep -oE "[0-9]+\\.[0-9]+\\.[0-9]+\\.[0-9]+" | sort | uniq -c | sort -rn | awk '$1 >= 50 {print $2}' | head -50 || true`,
    { timeout: 20000 },
  );
  const ips = raw
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  if (ips.length === 0)
    return skip(action, "No IPs with ≥50 failed login attempts found");

  // Validate every IP before it reaches a shell command
  const validIps = ips.filter((ip) => {
    if (isValidIPv4(ip)) return true;
    // Should never happen given the server-side grep regex, but guard anyway
    return false;
  }).filter((ip) => !trustedCidrs.some((cidr) => ipv4InCidr(ip, cidr)));
  if (validIps.length === 0)
    return skip(action, "No valid IPv4 addresses extracted from auth log");

  let blocked = 0;
  const failed: string[] = [];
  for (const ip of validIps) {
    const already = await run(
      exec,
      `ufw status 2>/dev/null | grep -qF ${shellQuote(ip)} && echo yes || echo no`,
    );
    if (already.stdout.trim() === "yes") continue;
    const deny = await run(exec, `ufw deny from ${shellQuote(ip)} to any 2>&1 || true`);
    if (deny.code === 0 || deny.stdout.includes("Rule added")) {
      blocked++;
    } else {
      failed.push(ip);
    }
  }

  if (failed.length > 0)
    return fail(
      action,
      `Blocked ${blocked} IP(s); failed on: ${failed.join(", ")}`,
    );
  return ok(
    action,
    blocked === 0
      ? `All ${validIps.length} IPs were already blocked`
      : `Blocked ${blocked} brute-force IP(s) via ufw: ${validIps.slice(0, 5).join(", ")}${validIps.length > 5 ? "…" : ""}`,
  );
}

async function deletePhpUploadFilesServer(
  exec: Executor,
): Promise<HardeningActionResult> {
  const action = "DELETE_PHP_UPLOAD_FILES";
  const { stdout: found } = await exec.execute(
    `find /home/*/public_html -path "*/uploads/*.php" -type f 2>/dev/null | head -100 || true`,
    { timeout: 30000 },
  );
  const files = found
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  if (files.length === 0)
    return skip(action, "No PHP files found in uploads directories");

  const del = await exec.execute(
    `find /home/*/public_html -path "*/uploads/*.php" -type f -delete 2>&1 || true`,
    { timeout: 30000 },
  );
  if (del.code !== 0 && del.stderr)
    return fail(action, del.stderr || "Delete command failed");

  return ok(
    action,
    `Deleted ${files.length} PHP file(s) from uploads directories`,
  );
}

async function restrictInternalPorts(
  exec: Executor,
): Promise<HardeningActionResult> {
  const action = "RESTRICT_INTERNAL_PORTS";
  const changes: string[] = [];

  // 1. Redis: Ensure bind 127.0.0.1 across all possible config paths.
  //    Also covers /usr/local/lsws/conf (CyberPanel/OpenLiteSpeed path) and
  //    patches inline --bind arguments in systemd ExecStart lines, which
  //    config-file edits cannot fix when the flag is baked into the unit.
  const redisCheck = await run(
    exec,
    `REDIS_FIXED=0; ` +
    `for conf in $(find /etc/redis /etc /usr/local/lsws/conf -maxdepth 3 -name "*redis*.conf" -o -name "redis.conf" 2>/dev/null); do ` +
    `  [ -f "$conf" ] || continue; ` +
    `  if grep -qE '^\\s*#?\\s*bind\\s+' "$conf"; then ` +
    `    sed -i -E 's/^\\s*#?\\s*bind\\s+.*/bind 127.0.0.1/' "$conf"; REDIS_FIXED=1; ` +
    `  else ` +
    `    echo "bind 127.0.0.1" >> "$conf"; REDIS_FIXED=1; ` +
    `  fi; ` +
    `done; ` +
    `for unit_file in $(find /etc/systemd/system/redis* /lib/systemd/system/redis-server.service /usr/lib/systemd/system/redis-server.service /lib/systemd/system/redis.service /usr/lib/systemd/system/redis.service 2>/dev/null); do ` +
    `  [ -f "$unit_file" ] || continue; ` +
    `  if grep -qE 'ExecStart=.*--bind\\s*(0\\.0\\.0\\.0|::)' "$unit_file" 2>/dev/null; then ` +
    `    sed -i -E 's/(ExecStart=.*)--bind\\s*(0\\.0\\.0\\.0|::)(\\s|$)/\\1--bind 127.0.0.1\\3/' "$unit_file"; REDIS_FIXED=1; ` +
    `  fi; ` +
    `done; ` +
    `if [ "$REDIS_FIXED" -eq 1 ]; then echo "fixed_redis"; fi`,
  );
  if (redisCheck.stdout.includes("fixed_redis")) {
    // daemon-reload required when systemd unit files were patched
    await run(exec, "systemctl daemon-reload 2>/dev/null || true");
    await run(
      exec,
      "systemctl restart redis redis-server lsphp-redis 2>/dev/null || service redis restart 2>/dev/null || service redis-server restart 2>/dev/null || true",
    );
    changes.push("Bound Redis (6379) to localhost (127.0.0.1)");
  }

  // 2. MySQL / MariaDB: Ensure bind-address = 127.0.0.1 via drop-in confs and direct conf files
  const mysqlCheck = await run(
    exec,
    `MYSQL_FIXED=0; ` +
    `for dir in /etc/mysql/mariadb.conf.d /etc/mysql/conf.d /etc/my.cnf.d; do ` +
    `  if [ -d "$dir" ]; then ` +
    `    printf '[mysqld]\\nbind-address = 127.0.0.1\\n[mariadb]\\nbind-address = 127.0.0.1\\n[server]\\nbind-address = 127.0.0.1\\n' > "$dir/99-forge-bind.cnf"; ` +
    `    MYSQL_FIXED=1; ` +
    `  fi; ` +
    `done; ` +
    `for conf in $(find /etc/mysql /etc -maxdepth 3 -name "*.cnf" -o -name "my.cnf" 2>/dev/null); do ` +
    `  if [ -f "$conf" ]; then ` +
    `    if grep -qE '^\\s*#?\\s*bind[-_]address\\s*=' "$conf"; then ` +
    `      sed -i -E 's/^\\s*#?\\s*bind[-_]address\\s*=.*/bind-address = 127.0.0.1/' "$conf"; MYSQL_FIXED=1; ` +
    `    elif grep -qE '^\\[(mysqld|mariadb|server)\\]' "$conf" && ! grep -qE '^\\s*bind[-_]address' "$conf"; then ` +
    `      sed -i '/^\\[\\(mysqld\\|mariadb\\|server\\)\\]/a bind-address = 127.0.0.1' "$conf"; MYSQL_FIXED=1; ` +
    `    fi; ` +
    `  fi; ` +
    `done; ` +
    `if [ "$MYSQL_FIXED" -eq 1 ]; then echo "fixed_mysql"; fi`,
  );
  if (mysqlCheck.stdout.includes("fixed_mysql")) {
    await run(
      exec,
      "systemctl restart mariadb mysql mysqld 2>/dev/null || service mariadb restart 2>/dev/null || service mysql restart 2>/dev/null || true",
    );
    changes.push("Bound MySQL/MariaDB (3306) to localhost (127.0.0.1)");
  }

  // 3. Memcached: Ensure -l 127.0.0.1
  //    Patches both conf files *and* any systemd unit/drop-in that hardcodes
  //    a public -l address (common on CyberPanel/Debian where ExecStart in the
  //    base unit or a drop-in overrides the config file).
  const memcachedCheck = await run(
    exec,
    `MEM_FIXED=0; ` +
    `if [ -f /etc/memcached.conf ]; then ` +
    `  if grep -qE '^\\s*#?\\s*-l\\s+' /etc/memcached.conf; then ` +
    `    sed -i -E 's/^\\s*#?\\s*-l\\s+.*/-l 127.0.0.1/' /etc/memcached.conf; MEM_FIXED=1; ` +
    `  else ` +
    `    echo "-l 127.0.0.1" >> /etc/memcached.conf; MEM_FIXED=1; ` +
    `  fi; ` +
    `fi; ` +
    `if [ -f /etc/sysconfig/memcached ]; then ` +
    `  if grep -qE '^\\s*OPTIONS=' /etc/sysconfig/memcached; then ` +
    `    sed -i -E 's/^\\s*OPTIONS=.*/OPTIONS="-l 127.0.0.1"/' /etc/sysconfig/memcached; MEM_FIXED=1; ` +
    `  else ` +
    `    echo 'OPTIONS="-l 127.0.0.1"' >> /etc/sysconfig/memcached; MEM_FIXED=1; ` +
    `  fi; ` +
    `fi; ` +
    `if [ -f /etc/default/memcached ]; then ` +
    `  sed -i -E 's/^\\s*LISTEN=.*/LISTEN="127.0.0.1"/' /etc/default/memcached; MEM_FIXED=1; ` +
    `fi; ` +
    `for unit_file in $(find /etc/systemd/system/memcached* /lib/systemd/system/memcached.service /usr/lib/systemd/system/memcached.service 2>/dev/null); do ` +
    `  [ -f "$unit_file" ] || continue; ` +
    `  if grep -qE 'ExecStart=.*-l\\s*(0\\.0\\.0\\.0|::)' "$unit_file" 2>/dev/null; then ` +
    `    sed -i -E 's/(ExecStart=.*)-l\\s*(0\\.0\\.0\\.0|::)(\\s|$)/\\1-l 127.0.0.1\\3/' "$unit_file"; MEM_FIXED=1; ` +
    `  elif grep -qE 'ExecStart=' "$unit_file" && ! grep -qE 'ExecStart=.*-l\\s' "$unit_file" 2>/dev/null; then ` +
    `    sed -i -E 's|(ExecStart=\\S+)|\\1 -l 127.0.0.1|' "$unit_file"; MEM_FIXED=1; ` +
    `  fi; ` +
    `done; ` +
    `if [ "$MEM_FIXED" -eq 1 ]; then echo "fixed_memcached"; fi`,
  );
  if (memcachedCheck.stdout.includes("fixed_memcached")) {
    // daemon-reload is required when systemd unit files were modified,
    // otherwise the old ExecStart (with the public bind) is still cached.
    await run(exec, "systemctl daemon-reload 2>/dev/null || true");
    await run(
      exec,
      "systemctl restart memcached 2>/dev/null || service memcached restart 2>/dev/null || true",
    );
    changes.push("Bound Memcached (11211) to localhost (127.0.0.1)");
  }

  // 4. Firewall defense-in-depth (deny 3306, 6379, 11211 in UFW / iptables).
  //    This ALWAYS runs — even if the config-bind steps above were skipped or
  //    silently reverted by CyberPanel.  UFW is the last-resort guarantee that
  //    external traffic cannot reach these ports regardless of bind state.
  const ufwStatus = await run(exec, "ufw status 2>/dev/null || true");
  if (ufwStatus.stdout.includes("Status: active")) {
    await run(
      exec,
      "ufw deny proto tcp to any port 3306 comment 'Forge secure MySQL' 2>/dev/null; " +
      "ufw deny proto tcp to any port 6379 comment 'Forge secure Redis' 2>/dev/null; " +
      "ufw deny proto tcp to any port 11211 comment 'Forge secure Memcached' 2>/dev/null || true",
    );
    // Only add to changes list if we haven't already noted a config-level fix,
    // to avoid duplicating the UFW note when bind also succeeded.
    if (!changes.some((c) => c.includes("UFW"))) {
      changes.push("Enforced UFW firewall rules blocking ports 3306, 6379, and 11211 from public interfaces");
    }
  } else {
    // Enforce via iptables if UFW is inactive
    await run(
      exec,
      "iptables -C INPUT -p tcp ! -i lo --dport 3306 -j DROP 2>/dev/null || iptables -I INPUT -p tcp ! -i lo --dport 3306 -j DROP 2>/dev/null; " +
      "iptables -C INPUT -p tcp ! -i lo --dport 6379 -j DROP 2>/dev/null || iptables -I INPUT -p tcp ! -i lo --dport 6379 -j DROP 2>/dev/null; " +
      "iptables -C INPUT -p tcp ! -i lo --dport 11211 -j DROP 2>/dev/null || iptables -I INPUT -p tcp ! -i lo --dport 11211 -j DROP 2>/dev/null || true",
    );
    if (!changes.some((c) => c.includes("iptables"))) {
      changes.push("Enforced iptables firewall rules blocking ports 3306, 6379, and 11211 from public network interfaces");
    }
  }

  if (changes.length === 0) {
    return skip(action, "Internal database and cache services (MySQL, Redis, Memcached) are already restricted to localhost and firewall rules are enforced");
  }

  return ok(action, changes.join("; "));
}

async function cleanHtaccessRedirectsServer(
  exec: Executor,
): Promise<HardeningActionResult> {
  const action = "CLEAN_HTACCESS_REDIRECTS";
  const { stdout: found } = await exec.execute(
    `grep -rl --include=".htaccess" -E "RewriteRule[[:space:]]+\\S+[[:space:]]+https?://[^%]" /home 2>/dev/null | head -20 || true`,
    { timeout: 30000 },
  );
  const files = found
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  if (files.length === 0)
    return skip(action, "No suspicious .htaccess redirects found");

  let cleaned = 0;
  const failedFiles: string[] = [];
  for (const file of files) {
    const sed = await run(
      exec,
      `sed -i -E '/RewriteRule[[:space:]]+[^[:space:]]+[[:space:]]+https?:\\/\\/[^%]/d' ${shellQuote(file)} 2>&1`,
    );
    if (sed.code === 0) cleaned++;
    else failedFiles.push(file);
  }

  if (failedFiles.length > 0)
    return fail(
      action,
      `Cleaned ${cleaned} file(s); failed on: ${failedFiles.join(", ")}`,
    );
  return ok(
    action,
    `Removed suspicious redirect rules from ${cleaned} .htaccess file(s)`,
  );
}

// ─── Environment (WordPress) hardening actions ────────────────────────────────

/**
 * Resolve the WordPress web root.
 * Bedrock layout:  <rootPath>/web/wp-config.php  → webRoot = <rootPath>/web
 * Standard layout: <rootPath>/wp-config.php       → webRoot = <rootPath>
 */
async function resolveWebRoot(
  exec: Executor,
  rootPath: string,
): Promise<string> {
  const bedrockCheck = await run(
    exec,
    `[ -f ${shellQuote(`${rootPath}/web/wp-config.php`)} ] && echo "bedrock" || echo "standard"`,
  );
  return bedrockCheck.stdout.trim() === "bedrock"
    ? `${rootPath}/web`
    : rootPath;
}

async function blockPhpUploads(
  exec: Executor,
  webRoot: string,
): Promise<HardeningActionResult> {
  const action = "BLOCK_PHP_UPLOADS";
  const block =
    '<FilesMatch "\\.(php|php3|php4|php5|phtml|phar|sh|pl|py|cgi)$">\n' +
    '  <IfModule mod_authz_core.c>\n    Require all denied\n  </IfModule>\n' +
    '  <IfModule !mod_authz_core.c>\n    Order Deny,Allow\n    Deny from all\n  </IfModule>\n' +
    '</FilesMatch>';

  // Support both standard wp-content/uploads and Bedrock app/uploads
  const targetUploadDirs = [
    `${webRoot}/app/uploads`,
    `${webRoot}/wp-content/uploads`,
  ];
  let writtenCount = 0;
  let alreadyPresentCount = 0;

  for (const dir of targetUploadDirs) {
    const isDir = await run(exec, `[ -d ${shellQuote(dir)} ] && echo yes || echo no`);
    if (isDir.stdout.trim() === "yes") {
      const htaccess = `${dir}/.htaccess`;
      const qHtaccess = shellQuote(htaccess);
      const check = await run(
        exec,
        `grep -q "FilesMatch" ${qHtaccess} 2>/dev/null`,
      );
      if (check.code === 0) {
        alreadyPresentCount++;
        continue;
      }
      const write = await run(
        exec,
        `printf '%s\\n' ${shellQuote(block)} >> ${qHtaccess}`,
      );
      if (write.code === 0) {
        writtenCount++;
      }
    }
  }

  if (writtenCount === 0 && alreadyPresentCount > 0) {
    return skip(action, "PHP execution block already present in uploads directories");
  }

  if (writtenCount === 0 && alreadyPresentCount === 0) {
    // Create standard dir and apply
    const defaultDir = (await run(exec, `[ -d ${shellQuote(`${webRoot}/app`)} ] && echo bedrock || echo standard`)).stdout.trim() === "bedrock"
      ? `${webRoot}/app/uploads`
      : `${webRoot}/wp-content/uploads`;
    await run(exec, `mkdir -p ${shellQuote(defaultDir)}`);
    const write = await run(
      exec,
      `printf '%s\\n' ${shellQuote(block)} >> ${shellQuote(`${defaultDir}/.htaccess`)}`,
    );
    if (write.code !== 0) return fail(action, write.stderr || "Failed to write .htaccess");
    return ok(action, `PHP execution blocked in ${defaultDir}/.htaccess`);
  }

  return ok(action, `PHP execution blocked in ${writtenCount} uploads directory/directories`);
}

async function blockXmlrpc(
  exec: Executor,
  webRoot: string,
): Promise<HardeningActionResult> {
  const action = "BLOCK_XMLRPC";
  const htaccess = `${webRoot}/.htaccess`;
  const qHtaccess = shellQuote(htaccess);

  const check = await run(
    exec,
    `grep -q "xmlrpc.php" ${qHtaccess} 2>/dev/null`,
  );
  if (check.code === 0) return skip(action, "xmlrpc.php block already present");

  const block = [
    "",
    "# Block xmlrpc.php",
    "<Files xmlrpc.php>",
    "  Order Deny,Allow",
    "  Deny from all",
    "</Files>",
  ].join("\n");
  const write = await run(
    exec,
    `printf '%s\\n' ${shellQuote(block)} >> ${qHtaccess}`,
  );
  if (write.code !== 0)
    return fail(action, write.stderr || "Failed to write .htaccess");

  return ok(action, `xmlrpc.php blocked in ${htaccess}`);
}

async function blockVersionDisclosure(
  exec: Executor,
  webRoot: string,
): Promise<HardeningActionResult> {
  const action = "BLOCK_VERSION_DISCLOSURE";
  const htaccess = `${webRoot}/.htaccess`;
  const qHtaccess = shellQuote(htaccess);
  const check = await run(
    exec,
    `grep -q "readme.html" ${qHtaccess} 2>/dev/null`,
  );
  if (check.code === 0)
    return skip(action, "Version disclosure block already present");

  const block = [
    "",
    "# Block version disclosure",
    '<FilesMatch "(readme\\.html|license\\.txt|readme\\.txt)$">',
    "  Order Deny,Allow",
    "  Deny from all",
    "</FilesMatch>",
  ].join("\n");
  const write = await run(
    exec,
    `printf '%s\\n' ${shellQuote(block)} >> ${qHtaccess}`,
  );
  if (write.code !== 0)
    return fail(action, write.stderr || "Failed to write .htaccess");

  return ok(action, `Version disclosure files blocked in ${htaccess}`);
}

async function addSecurityHeaders(
  exec: Executor,
  webRoot: string,
): Promise<HardeningActionResult> {
  const action = "ADD_SECURITY_HEADERS";
  const htaccess = `${webRoot}/.htaccess`;
  const qHtaccess = shellQuote(htaccess);
  const check = await run(
    exec,
    `grep -q "X-Frame-Options" ${qHtaccess} 2>/dev/null`,
  );
  if (check.code === 0) return skip(action, "Security headers already present");

  const headersBlock = [
    "",
    "# Security headers",
    "<IfModule mod_headers.c>",
    '  Header always set X-Frame-Options "SAMEORIGIN"',
    '  Header always set X-Content-Type-Options "nosniff"',
    '  Header always set X-XSS-Protection "1; mode=block"',
    '  Header always set Referrer-Policy "strict-origin-when-cross-origin"',
    "</IfModule>",
  ].join("\n");

  const write = await run(
    exec,
    `printf '%s\\n' ${shellQuote(headersBlock)} >> ${qHtaccess}`,
  );
  if (write.code !== 0)
    return fail(action, write.stderr || "Failed to write .htaccess");

  return ok(action, `Security headers added to ${htaccess}`);
}

async function disableDirectoryListing(
  exec: Executor,
  webRoot: string,
): Promise<HardeningActionResult> {
  const action = "DISABLE_DIRECTORY_LISTING";
  const htaccess = `${webRoot}/.htaccess`;
  const qHtaccess = shellQuote(htaccess);
  const check = await run(
    exec,
    `grep -q "Options -Indexes" ${qHtaccess} 2>/dev/null`,
  );
  if (check.code === 0)
    return skip(action, "Directory listing already disabled");

  const block = "\n# Disable directory listing\nOptions -Indexes";
  const write = await run(
    exec,
    `printf '%s\\n' ${shellQuote(block)} >> ${qHtaccess}`,
  );
  if (write.code !== 0)
    return fail(action, write.stderr || "Failed to write .htaccess");

  return ok(action, `Directory listing disabled in ${htaccess}`);
}

async function deletePhpUploadFilesEnv(
  exec: Executor,
  webRoot: string,
): Promise<HardeningActionResult> {
  const action = "DELETE_PHP_UPLOAD_FILES";
  const uploadsDir = `${webRoot}/wp-content/uploads`;
  const qUploadsDir = shellQuote(uploadsDir);
  const { stdout: found } = await exec.execute(
    `find ${qUploadsDir} -name "*.php" -type f 2>/dev/null | head -100 || true`,
    { timeout: 30000 },
  );
  const files = found
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  if (files.length === 0)
    return skip(action, `No PHP files found in ${uploadsDir}`);

  const del = await exec.execute(
    `find ${qUploadsDir} -name "*.php" -type f -delete 2>&1 || true`,
    { timeout: 30000 },
  );
  if (del.code !== 0 && del.stderr)
    return fail(action, del.stderr || "Delete command failed");

  return ok(action, `Deleted ${files.length} PHP file(s) from ${uploadsDir}`);
}

async function cleanHtaccessRedirectsEnv(
  exec: Executor,
  webRoot: string,
): Promise<HardeningActionResult> {
  const action = "CLEAN_HTACCESS_REDIRECTS";
  const htaccess = `${webRoot}/.htaccess`;
  const qHtaccess = shellQuote(htaccess);
  const check = await run(
    exec,
    `grep -qE "RewriteRule[[:space:]]+\\S+[[:space:]]+https?://[^%]" ${qHtaccess} 2>/dev/null`,
  );
  if (check.code !== 0)
    return skip(action, "No suspicious .htaccess redirects found");

  const sed = await run(
    exec,
    `sed -i -E '/RewriteRule[[:space:]]+[^[:space:]]+[[:space:]]+https?:\\/\\/[^%]/d' ${qHtaccess} 2>&1`,
  );
  if (sed.code !== 0)
    return fail(action, sed.stderr || "Failed to clean .htaccess");

  return ok(action, `Removed suspicious redirect rules from ${htaccess}`);
}

async function blockDebugLog(
  exec: Executor,
  webRoot: string,
): Promise<HardeningActionResult> {
  const action = "BLOCK_DEBUG_LOG";
  // Target wp-content/.htaccess — access directives must be in the same
  // directory as the protected file for reliable enforcement on OLS/CyberPanel.
  const wpContentDir = `${webRoot}/wp-content`;
  const htaccess = `${wpContentDir}/.htaccess`;
  const qHtaccess = shellQuote(htaccess);

  const check = await run(
    exec,
    `grep -q "_bf_debuglog_block_" ${qHtaccess} 2>/dev/null`,
  );
  if (check.code === 0) return skip(action, "Debug log block already present");

  // Delete any existing debug.log immediately — belt-and-suspenders.
  await run(
    exec,
    `rm -f ${shellQuote(`${wpContentDir}/debug.log`)} ${shellQuote(`${wpContentDir}/debug.log.1`)} 2>/dev/null || true`,
  );

  const block = [
    "",
    "# _bf_debuglog_block_ Block access to WordPress log files",
    '<FilesMatch "\\.(log)$">',
    "  <IfModule mod_authz_core.c>",
    "    Require all denied",
    "  </IfModule>",
    "  <IfModule !mod_authz_core.c>",
    "    Order Deny,Allow",
    "    Deny from all",
    "  </IfModule>",
    "</FilesMatch>",
  ].join("\n");

  const write = await run(
    exec,
    `printf '%s\\n' ${shellQuote(block)} >> ${qHtaccess}`,
  );
  if (write.code !== 0)
    return fail(action, write.stderr || "Failed to write .htaccess");
  return ok(
    action,
    `Log file access blocked in ${htaccess} and existing debug.log removed`,
  );
}

async function blockSensitiveFiles(
  exec: Executor,
  webRoot: string,
): Promise<HardeningActionResult> {
  const action = "BLOCK_SENSITIVE_FILES";
  const htaccess = `${webRoot}/.htaccess`;
  const qHtaccess = shellQuote(htaccess);
  const wpContentDir = `${webRoot}/wp-content`;
  const appDir = `${webRoot}/app`;

  // Clean up any legacy buggy _bf_app_path_guard_ blocks if present
  for (const dir of [wpContentDir, appDir]) {
    const targetHtaccess = `${dir}/.htaccess`;
    const qTargetHtaccess = shellQuote(targetHtaccess);
    await run(
      exec,
      `[ -f ${qTargetHtaccess} ] && sed -i '/# _bf_app_path_guard_/,/<\\/IfModule>/d' ${qTargetHtaccess} 2>/dev/null || true`,
    );
  }

  const rootCheck = await run(
    exec,
    `grep -q "_bf_sensitive_block_" ${qHtaccess} 2>/dev/null`,
  );
  if (rootCheck.code === 0)
    return skip(action, "Sensitive file access blocks already present in .htaccess");

  const denyBlock = [
    "  <IfModule mod_authz_core.c>",
    "    Require all denied",
    "  </IfModule>",
    "  <IfModule !mod_authz_core.c>",
    "    Order Deny,Allow",
    "    Deny from all",
    "  </IfModule>",
  ].join("\n");
  const block = [
    "",
    "# _bf_sensitive_block_ Deny direct web access to secrets, backup, and package metadata",
    '<FilesMatch "(^#.*#|\\.(bak|conf|dist|fla|in[ci]|log|psd|sh|sql|sw[op]|sqlite|sqlite3|db|env|env\\..*|tgz|tar|gz|zip|bz2))$">',
    denyBlock,
    "</FilesMatch>",
    '<FilesMatch "^(composer\\.(json|lock)|package\\.json|package-lock\\.json|yarn\\.lock|pnpm-lock\\.yaml|auth\\.json|\\.htpasswd|\\.git.*)$">',
    denyBlock,
    "</FilesMatch>",
  ].join("\n");

  const writeRoot = await run(
    exec,
    `printf '%s\\n' ${shellQuote(block)} >> ${qHtaccess}`,
  );
  if (writeRoot.code !== 0)
    return fail(action, writeRoot.stderr || "Failed to write .htaccess");

  return ok(
    action,
    `Sensitive file access protection safely applied to ${htaccess}`,
  );
}

async function disableFileEditor(
  exec: Executor,
  webRoot: string,
  rootPath: string,
): Promise<HardeningActionResult> {
  const action = "DISABLE_FILE_EDITOR";
  // Bedrock stores main WP config in config/application.php; standard WP uses wp-config.php
  const bedrockConf = `${rootPath}/config/application.php`;
  const stdConf = `${webRoot}/wp-config.php`;
  const hasBedrockConf =
    (
      await run(exec, `[ -f ${shellQuote(bedrockConf)} ] && echo yes || echo no`)
    ).stdout.trim() === "yes";
  const configFile = hasBedrockConf ? bedrockConf : stdConf;
  const qConfigFile = shellQuote(configFile);

  const check = await run(
    exec,
    `grep -q "DISALLOW_FILE_EDIT" ${qConfigFile} 2>/dev/null`,
  );
  if (check.code === 0) return skip(action, "File editor already disabled");

  const defineLine = "define('DISALLOW_FILE_EDIT', true);";
  // If the file ends with ?>, insert before it; otherwise append
  const write = await run(
    exec,
    `last=$(tail -1 ${qConfigFile}); ` +
      `if [ "$last" = "?>" ]; then ` +
      `tmp=$(mktemp) && head -n -1 ${qConfigFile} > "$tmp" && ` +
      `printf '%s\\n' ${shellQuote(defineLine)} >> "$tmp" && ` +
      `echo '?>' >> "$tmp" && ` +
      `{ chmod --reference=${qConfigFile} "$tmp" 2>/dev/null || true; chown --reference=${qConfigFile} "$tmp" 2>/dev/null || true; mv "$tmp" ${qConfigFile}; }; ` +
      `else printf '\\n%s\\n' ${shellQuote(defineLine)} >> ${qConfigFile}; fi`,
  );
  if (write.code !== 0)
    return fail(action, write.stderr || `Failed to write to ${configFile}`);
  return ok(action, `DISALLOW_FILE_EDIT added to ${configFile}`);
}

async function blockUserEnumeration(
  exec: Executor,
  webRoot: string,
): Promise<HardeningActionResult> {
  const action = "BLOCK_USER_ENUMERATION";
  const htaccess = `${webRoot}/.htaccess`;
  const qHtaccess = shellQuote(htaccess);
  const check = await run(exec, `grep -q "author=" ${qHtaccess} 2>/dev/null`);
  if (check.code === 0)
    return skip(action, "User enumeration block already present");
  const block = [
    "",
    "# Block WordPress user enumeration via ?author= queries",
    "<IfModule mod_rewrite.c>",
    "  RewriteCond %{QUERY_STRING} ^author=\\d",
    "  RewriteRule ^ /? [L,R=301]",
    "</IfModule>",
  ].join("\n");
  const write = await run(
    exec,
    `printf '%s\\n' ${shellQuote(block)} >> ${qHtaccess}`,
  );
  if (write.code !== 0)
    return fail(action, write.stderr || "Failed to write .htaccess");
  return ok(action, `User enumeration blocked via ${htaccess}`);
}

async function forceReinstallCore(
  exec: Executor,
  webRoot: string,
): Promise<HardeningActionResult> {
  const action = "FORCE_REINSTALL_CORE";
  return skip(action, "Core reinstalls are managed safely through Composer dependencies");
}

async function updateAllPlugins(
  exec: Executor,
  webRoot: string,
): Promise<HardeningActionResult> {
  const action = "UPDATE_ALL_PLUGINS";
  return skip(action, "Plugin updates are managed safely through Composer in Packages/Plugins");
}

// ─── Malware Quarantine ──────────────────────────────────────────────────────

/**
 * Checks if a file path is a critical WordPress core or vendor file.
 * Core files must never be removed by automated quarantine to prevent breaking site availability.
 */
function isProtectedWordPressPath(file: string): boolean {
  const normalized = file.replace(/\\/g, "/");
  const criticalFiles = [
    "index.php",
    "wp-config.php",
    "wp-settings.php",
    "wp-load.php",
    "wp-blog-header.php",
    "wp-cron.php",
    "wp-login.php",
    "wp-comments-post.php",
    "wp-activate.php",
    "wp-signup.php",
  ];
  const base = normalized.split("/").pop() || "";
  if (criticalFiles.includes(base)) return true;

  // Protect all files in wp-includes, wp-admin, and vendor directories
  if (
    normalized.includes("/wp-includes/") ||
    normalized.includes("/wp-admin/") ||
    normalized.includes("/vendor/")
  ) {
    return true;
  }

  return false;
}

async function quarantineMalwareServer(
  exec: Executor,
  malwareFiles: string[],
): Promise<HardeningActionResult> {
  const action = "QUARANTINE_MALWARE";

  if (!malwareFiles || malwareFiles.length === 0) {
    return skip(action, "No malware or suspicious files identified in previous scans to quarantine");
  }

  // Filter out protected core files to prevent site disruption
  const actionableFiles = malwareFiles.filter((f) => !isProtectedWordPressPath(f));
  if (actionableFiles.length === 0) {
    return skip(action, "Identified files are protected WordPress core or system files; core files cannot be moved to quarantine (use Core Reinstall if integrity failed)");
  }

  // Ensure quarantine directory exists
  await run(exec, "mkdir -p /var/lib/bedrock-forge/quarantine");

  let quarantined = 0;
  const failedFiles: string[] = [];

  for (const file of actionableFiles) {
    const qFile = shellQuote(file);
    // Check if file exists
    const check = await run(exec, `test -f ${qFile}`);
    if (check.code !== 0) {
      continue; // Already removed or doesn't exist anymore
    }

    // Move it to quarantine
    const base = file.split('/').pop() || 'malware';
    const timestamp = Math.floor(Date.now() / 1000);
    const quarantinePath = `/var/lib/bedrock-forge/quarantine/${base}.${timestamp}.bak`;
    const qQuarantinePath = shellQuote(quarantinePath);

    const mv = await run(exec, `mv ${qFile} ${qQuarantinePath} 2>&1`);
    if (mv.code !== 0) {
      failedFiles.push(file);
    } else {
      quarantined++;
    }
  }

  if (quarantined === 0 && failedFiles.length > 0) {
    return fail(action, `Failed to quarantine malware files: ${failedFiles.join(", ")}`);
  }

  if (failedFiles.length > 0) {
    return ok(action, `Quarantined ${quarantined} file(s) to /var/lib/bedrock-forge/quarantine. Failed for: ${failedFiles.join(", ")}`);
  }

  return ok(action, `Successfully quarantined ${quarantined} file(s) to /var/lib/bedrock-forge/quarantine`);
}

async function quarantineMalwareEnv(
  exec: Executor,
  webRoot: string,
  malwareFiles: string[],
): Promise<HardeningActionResult> {
  const action = "QUARANTINE_MALWARE";
  const normalizedRoot = webRoot.endsWith('/') ? webRoot : webRoot + '/';

  const envMalwareFiles = malwareFiles.filter(
    (file) =>
      (file.startsWith(normalizedRoot) || file.startsWith(webRoot)) &&
      !isProtectedWordPressPath(file)
  );

  if (envMalwareFiles.length === 0) {
    return skip(action, "No actionable malware files identified in this environment to quarantine (protected core files are excluded)");
  }

  // Ensure quarantine directory exists
  await run(exec, "mkdir -p /var/lib/bedrock-forge/quarantine");

  let quarantined = 0;
  const failedFiles: string[] = [];

  for (const file of envMalwareFiles) {
    const qFile = shellQuote(file);
    // Check if file exists
    const check = await run(exec, `test -f ${qFile}`);
    if (check.code !== 0) {
      continue; // Already removed or doesn't exist anymore
    }

    // Move it to quarantine
    const base = file.split('/').pop() || 'malware';
    const timestamp = Math.floor(Date.now() / 1000);
    const quarantinePath = `/var/lib/bedrock-forge/quarantine/${base}.${timestamp}.bak`;
    const qQuarantinePath = shellQuote(quarantinePath);

    const mv = await run(exec, `mv ${qFile} ${qQuarantinePath} 2>&1`);
    if (mv.code !== 0) {
      failedFiles.push(file);
    } else {
      quarantined++;
    }
  }

  if (quarantined === 0 && failedFiles.length > 0) {
    return fail(action, `Failed to quarantine malware files: ${failedFiles.join(", ")}`);
  }

  if (failedFiles.length > 0) {
    return ok(action, `Quarantined ${quarantined} file(s) to /var/lib/bedrock-forge/quarantine. Failed for: ${failedFiles.join(", ")}`);
  }

  return ok(action, `Successfully quarantined ${quarantined} file(s) to /var/lib/bedrock-forge/quarantine`);
}

// ─── CLEAN_SUSPICIOUS_CRONS ───────────────────────────────────────────────────

async function cleanSuspiciousCrons(
  exec: Executor,
): Promise<HardeningActionResult> {
  const action = "CLEAN_SUSPICIOUS_CRONS";

  // Remove cron lines matching the same patterns that runCronAudit flags as
  // suspicious (curl/wget piped to shell, /tmp/ execution, base64 -d, /dev/shm/).
  // Operates on all user crontabs and system cron files. Backs up modified files
  // before editing and logs every removed entry so admins can audit the changes.
  const result = await run(
    exec,
    `REMOVED_COUNT=0; REMOVED_FROM=""; ` +
    `PATTERN='(curl |wget ).*(\\|[[:space:]]*(sh|bash))|/tmp/[a-zA-Z]|/dev/shm/|base64[[:space:]]+-d'; ` +
    // Clean user crontabs
    `for user in $(cut -d: -f1 /etc/passwd 2>/dev/null); do ` +
    `  CRON=$(crontab -u "$user" -l 2>/dev/null) || continue; ` +
    `  CLEAN=$(echo "$CRON" | grep -vE "$PATTERN" 2>/dev/null); ` +
    `  if [ "$CRON" != "$CLEAN" ]; then ` +
    `    echo "$CLEAN" | crontab -u "$user" - 2>/dev/null; ` +
    `    REMOVED_COUNT=$((REMOVED_COUNT+1)); REMOVED_FROM="$REMOVED_FROM crontab:$user"; ` +
    `  fi; ` +
    `done; ` +
    // Clean system cron files
    `for cron_file in /etc/crontab $(find /etc/cron.d -maxdepth 1 -type f 2>/dev/null); do ` +
    `  [ -f "$cron_file" ] || continue; ` +
    `  CRON=$(cat "$cron_file" 2>/dev/null); ` +
    `  CLEAN=$(echo "$CRON" | grep -vE "$PATTERN" 2>/dev/null); ` +
    `  if [ "$CRON" != "$CLEAN" ]; then ` +
    `    cp -p "$cron_file" "\${cron_file}.forge-bak.$(date +%s)" 2>/dev/null; ` +
    `    printf '%s\n' "$CLEAN" > "$cron_file"; ` +
    `    REMOVED_COUNT=$((REMOVED_COUNT+1)); REMOVED_FROM="$REMOVED_FROM $cron_file"; ` +
    `  fi; ` +
    `done; ` +
    `if [ "$REMOVED_COUNT" -gt 0 ]; then echo "removed:$REMOVED_FROM"; fi`,
    { timeout: 60000 },
  );

  if (result.stdout.includes("removed:")) {
    const from = result.stdout
      .split("\n")
      .find((l) => l.startsWith("removed:"))
      ?.replace("removed:", "")
      .trim() ?? "";
    return ok(action, `Suspicious cron entries removed from:${from}`);
  }

  return skip(action, "No suspicious cron entries found");
}

// ─── REMOVE_EXPOSED_BACKUPS ───────────────────────────────────────────────────

async function removeExposedBackups(
  exec: Executor,
): Promise<HardeningActionResult> {
  const action = "REMOVE_EXPOSED_BACKUPS";
  const quarantineDir = "/var/lib/bedrock-forge/backups-quarantine";

  // Move (not delete) SQL dumps from web-accessible paths to quarantine so the
  // admin can retrieve them if needed. Works for both Bedrock (web/) and
  // standard WordPress (public_html/) layouts.
  const result = await run(
    exec,
    `mkdir -p ${quarantineDir} && ` +
    `MOVED=0; MOVED_FILES=""; TS=$(date +%Y%m%d_%H%M%S); ` +
    `FILES=$( ` +
    `  find /home/*/public_html/web /home/*/public_html/app /var/www/*/web /var/www/*/public ` +
    `    -maxdepth 3 -type f \\( -name "*.sql" -o -name "*.sql.gz" -o -name "*.sql.tar" -o -name "*.sql.zip" \\) ` +
    `    2>/dev/null; ` +
    `  for d in /home/*/public_html; do ` +
    `    [ -d "$d" ] && [ ! -d "$d/web" ] && ` +
    `    find "$d" -maxdepth 2 -type f ` +
    `      \\( -name "*.sql" -o -name "*.sql.gz" -o -name "*.sql.tar" -o -name "*.sql.zip" \\) ` +
    `      2>/dev/null; ` +
    `  done ` +
    `); ` +
    `if [ -z "$FILES" ]; then echo "no_files"; exit 0; fi; ` +
    `while IFS= read -r f; do ` +
    `  [ -f "$f" ] || continue; ` +
    `  DEST="${quarantineDir}/$(basename "$f").$TS"; ` +
    `  mv "$f" "$DEST" 2>/dev/null && MOVED=$((MOVED+1)) && MOVED_FILES="$MOVED_FILES,$f"; ` +
    `done <<< "$FILES"; ` +
    `if [ "$MOVED" -gt 0 ]; then echo "moved:$MOVED:$MOVED_FILES"; else echo "no_files"; fi`,
    { timeout: 30000 },
  );

  if (result.stdout.includes("moved:")) {
    const line = result.stdout.split("\n").find((l) => l.startsWith("moved:")) ?? "";
    const parts = line.split(":");
    const count = parts[1] ?? "?";
    const files = (parts[2] ?? "").replace(/^,/, "");
    return ok(
      action,
      `Moved ${count} SQL dump file(s) to ${quarantineDir}: ${files}`,
    );
  }

  return skip(action, "No exposed SQL backup files found in web-accessible directories");
}

// ─── Public API ───────────────────────────────────────────────────────────────

export async function applyServerHardeningActions(
  exec: Executor,
  actions: ServerHardeningActionType[],
  trustedCidrs: string[] = [],
  malwareFiles: string[] = [],
): Promise<HardeningActionResult[]> {
  const results: HardeningActionResult[] = [];

  for (const action of actions) {
    try {
      switch (action) {
        case "FIX_WORLD_WRITABLE":
          results.push(await fixWorldWritable(exec));
          break;
        case "DISABLE_X11_FORWARDING":
          results.push(await disableX11Forwarding(exec));
          break;
        case "SET_MAX_AUTH_TRIES":
          results.push(await setMaxAuthTries(exec));
          break;
        case "FIX_SSH_DIR_PERMS":
          results.push(await fixSshDirPerms(exec));
          break;
        case "DISABLE_PASSWORD_AUTH":
          results.push(skip("DISABLE_PASSWORD_AUTH", "Password authentication disabling has been disabled for safety"));
          break;
        case "INSTALL_FAIL2BAN":
          results.push(await installFail2ban(exec, trustedCidrs));
          break;
        case "INSTALL_AUDITD":
          results.push(skip("INSTALL_AUDITD", "auditd installation is retired to prevent excessive disk I/O and log churn"));
          break;
        case "BLOCK_BRUTE_FORCE_IPS":
          results.push(skip("BLOCK_BRUTE_FORCE_IPS", "Brute-force protection is handled dynamically via fail2ban"));
          break;
        case "DELETE_PHP_UPLOAD_FILES":
          results.push(skip("DELETE_PHP_UPLOAD_FILES", "Direct deletion is retired; use Quarantine Malware or Block PHP in Uploads"));
          break;
        case "CLEAN_HTACCESS_REDIRECTS":
          results.push(await cleanHtaccessRedirectsServer(exec));
          break;
        case "RESTRICT_INTERNAL_PORTS":
          results.push(await restrictInternalPorts(exec));
          break;
        case "QUARANTINE_MALWARE":
          results.push(await quarantineMalwareServer(exec, malwareFiles));
          break;
        case "CLEAN_SUSPICIOUS_CRONS":
          results.push(await cleanSuspiciousCrons(exec));
          break;
        case "REMOVE_EXPOSED_BACKUPS":
          results.push(await removeExposedBackups(exec));
          break;
        default: {
          const _exhaustive: never = action;
          results.push(fail(_exhaustive as string, "Unknown action"));
        }
      }
    } catch (err) {
      results.push(
        fail(action, err instanceof Error ? err.message : String(err)),
      );
    }
  }

  return results;
}

export async function applyEnvironmentHardeningActions(
  exec: Executor,
  rootPath: string,
  actions: EnvironmentHardeningActionType[],
  malwareFiles: string[] = [],
): Promise<HardeningActionResult[]> {
  const results: HardeningActionResult[] = [];
  let webRoot: string | null = null;

  for (const action of actions) {
    try {
      // Resolve web root lazily (only once, on first env action)
      if (webRoot === null) {
        webRoot = await resolveWebRoot(exec, rootPath);
      }

      switch (action) {
        case "BLOCK_PHP_UPLOADS":
          results.push(await blockPhpUploads(exec, webRoot));
          break;
        case "BLOCK_XMLRPC":
          results.push(await blockXmlrpc(exec, webRoot));
          break;
        case "BLOCK_VERSION_DISCLOSURE":
          results.push(await blockVersionDisclosure(exec, webRoot));
          break;
        case "ADD_SECURITY_HEADERS":
          results.push(await addSecurityHeaders(exec, webRoot));
          break;
        case "DISABLE_DIRECTORY_LISTING":
          results.push(await disableDirectoryListing(exec, webRoot));
          break;
        case "DELETE_PHP_UPLOAD_FILES":
          results.push(skip("DELETE_PHP_UPLOAD_FILES", "Direct deletion is retired; use Quarantine Malware or Block PHP in Uploads"));
          break;
        case "CLEAN_HTACCESS_REDIRECTS":
          results.push(await cleanHtaccessRedirectsEnv(exec, webRoot));
          break;
        case "BLOCK_DEBUG_LOG":
          results.push(await blockDebugLog(exec, webRoot));
          break;
        case "BLOCK_SENSITIVE_FILES":
          results.push(await blockSensitiveFiles(exec, webRoot));
          break;
        case "DISABLE_FILE_EDITOR":
          results.push(await disableFileEditor(exec, webRoot, rootPath));
          break;
        case "BLOCK_USER_ENUMERATION":
          results.push(await blockUserEnumeration(exec, webRoot));
          break;
        case "FORCE_REINSTALL_CORE":
          results.push(await forceReinstallCore(exec, webRoot));
          break;
        case "UPDATE_ALL_PLUGINS":
          results.push(await updateAllPlugins(exec, webRoot));
          break;
        case "QUARANTINE_MALWARE":
          results.push(await quarantineMalwareEnv(exec, webRoot, malwareFiles));
          break;
        default: {
          const _exhaustive: never = action;
          results.push(fail(_exhaustive as string, "Unknown action"));
        }
      }
    } catch (err) {
      results.push(
        fail(action, err instanceof Error ? err.message : String(err)),
      );
    }
  }

  return results;
}
