import { Injectable, Logger, Optional } from "@nestjs/common";
import { InjectQueue } from "@nestjs/bullmq";
import type { Queue } from "bullmq";
import { promises as dnsPromises } from "dns";
import * as tls from "tls";
import { dirname } from "path";
import {
  JOB_TYPES,
  QUEUES,
  shellQuote,
  type SecurityFinding,
} from "@bedrock-forge/shared";
import { PrismaService } from "../../../prisma/prisma.service";
import { makeFinding } from "../scoring";

type RemoteExec = {
  execute(
    cmd: string,
    opts?: { timeout?: number },
  ): Promise<{ stdout: string; stderr: string; code: number }>;
};

interface AdminSnapshotRecord {
  admins: Array<{ id: number; login: string; email: string }>;
  appPasswordUsers: string[];
  capturedAt: string;
}

const WEAK_ADMIN_USERNAMES = new Set([
  "admin",
  "administrator",
  "wpadmin",
  "wordpress",
  "test",
  "root",
  "user",
]);

/**
 * Wraps heavier remote disk commands in Linux idle I/O and lowest CPU scheduling priority,
 * falling back gracefully on containerized/LXC systems where `ionice` is restricted.
 */
export function wrapIdlePriorityCommand(innerCmd: string): string {
  return `(if command -v ionice >/dev/null 2>&1; then ionice -c 3 nice -n 19 sh -c ${shellQuote(innerCmd)} 2>/dev/null || nice -n 19 sh -c ${shellQuote(innerCmd)}; else nice -n 19 sh -c ${shellQuote(innerCmd)} 2>/dev/null || sh -c ${shellQuote(innerCmd)}; fi)`;
}

@Injectable()
export class SecurityExtendedChecksService {
  private readonly logger = new Logger(SecurityExtendedChecksService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    @InjectQueue(QUEUES.NOTIFICATIONS)
    private readonly notificationsQueue?: Queue,
  ) {}

  /**
   * Runs strictly read-only, zero-harm extended WordPress/Bedrock/Web checks:
   * - Bedrock `.env` permissions, `WP_ENV` production mismatch, & `.env` salts strength
   * - Exposed archives/installers/debug scripts in webroot (`dup-installer`, `phpinfo.php`, `.zip`)
   * - Read-only PDO database inspection (backdated/hidden admins, application passwords, `wp_options` hijacking, skimmer scripts)
   * - External HTTP security headers, TLS certificate chain/protocol validation, Googlebot SEO spam cloaking, & DNS SPF/DMARC
   */
  async runExtendedEnvironmentAudit(params: {
    exec: RemoteExec;
    rootPath: string;
    environmentId?: number;
    envType?: string;
    siteUrl?: string;
  }): Promise<SecurityFinding[]> {
    const { exec, rootPath, environmentId, envType, siteUrl } = params;
    const cleanRoot = rootPath.replace(/\/+$/, "");

    const [
      bedrockFindings,
      exposedArtifactsFindings,
      dbFindings,
      externalWebFindings,
    ] = await Promise.all([
      this.auditBedrockEnvFile(exec, cleanRoot, envType).catch(() => []),
      this.auditExposedWebrootArtifacts(exec, cleanRoot).catch(() => []),
      this.auditWordpressDatabaseReadOnly(
        exec,
        cleanRoot,
        environmentId,
        siteUrl,
      ).catch(() => []),
      siteUrl
        ? this.auditExternalWebAndDnsPosture(siteUrl, envType).catch(() => [])
        : Promise.resolve([]),
    ]);

    return [
      ...bedrockFindings,
      ...exposedArtifactsFindings,
      ...dbFindings,
      ...externalWebFindings,
    ];
  }

  // ─── 1. Bedrock .env Permissions, WP_ENV & Salts Hygiene (Read-Only) ──────

  private async auditBedrockEnvFile(
    exec: RemoteExec,
    rootPath: string,
    envType?: string,
  ): Promise<SecurityFinding[]> {
    const findings: SecurityFinding[] = [];
    const candidates = [`${rootPath}/.env`, `${dirname(rootPath)}/.env`];
    let envPath: string | null = null;

    for (const cand of candidates) {
      const { stdout } = await exec.execute(
        `test -f ${shellQuote(cand)} && echo found || echo missing`,
        { timeout: 6_000 },
      );
      if (stdout.trim() === "found") {
        envPath = cand;
        break;
      }
    }

    if (!envPath) return findings;

    // Never return raw secret values from the remote server — inspect lengths & booleans remotely!
    const inspectPhp = [
      `$f = $argv[1];`,
      `$perms = substr(sprintf('%o', @fileperms($f)), -3);`,
      `$lines = @file($f, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [];`,
      `$wpEnv = null; $weakSalts = [];`,
      `$saltKeys = ['AUTH_KEY','SECURE_AUTH_KEY','LOGGED_IN_KEY','NONCE_KEY'];`,
      `foreach ($lines as $l) {`,
      `  $t = trim($l); if ($t === '' || $t[0] === '#') continue;`,
      `  if (strpos($t, '=') === false) continue;`,
      `  list($k, $v) = explode('=', $t, 2);`,
      `  $k = trim(preg_replace('/^export\\s+/', '', $k));`,
      `  $v = trim($v, " \\t\\n\\r\\"'");`,
      `  if ($k === 'WP_ENV') $wpEnv = strtolower($v);`,
      `  if (in_array($k, $saltKeys, true)) {`,
      `    if (strlen($v) < 32 || stripos($v, 'generateme') !== false || stripos($v, 'put your unique') !== false) {`,
      `      $weakSalts[] = $k;`,
      `    }`,
      `  }`,
      `}`,
      `echo json_encode(['perms'=>$perms,'wp_env'=>$wpEnv,'weak_salts'=>$weakSalts]);`,
    ].join(" ");

    const { stdout } = await exec.execute(
      `php -r ${shellQuote(inspectPhp)} ${shellQuote(envPath)} 2>/dev/null || true`,
      { timeout: 8_000 },
    );

    try {
      const info = JSON.parse(stdout.trim()) as {
        perms?: string;
        wp_env?: string | null;
        weak_salts?: string[];
      };

      if (
        info.perms &&
        !["400", "440", "600", "640"].includes(info.perms)
      ) {
        findings.push(
          makeFinding(
            info.perms === "666" || info.perms === "777" ? "critical" : "high",
            "FILE_PERMISSIONS",
            `Bedrock .env file has overly permissive mode (${info.perms})`,
            `The .env file at ${envPath} contains database credentials and authentication salts, and is readable by other users on the system.`,
            {
              resource: envPath,
              remediation: `Restrict .env permissions so only the site owner/web group can read it: chmod 640 ${envPath}`,
              metadata: { permissions: info.perms },
            },
          ),
        );
      }

      const isProdEnv =
        !envType || envType.toLowerCase().includes("prod");
      if (
        isProdEnv &&
        info.wp_env &&
        (info.wp_env === "development" || info.wp_env === "dev")
      ) {
        findings.push(
          makeFinding(
            "high",
            "WP_CONFIG",
            `Production environment has WP_ENV=${info.wp_env} in .env`,
            "Running Bedrock with WP_ENV=development on a production site automatically enables WP_DEBUG, error display, and search-engine noindex rules.",
            {
              resource: envPath,
              remediation:
                "Set WP_ENV=production in the environment .env file via Project > Remote Config.",
              metadata: { wp_env: info.wp_env },
            },
          ),
        );
      }

      if (Array.isArray(info.weak_salts) && info.weak_salts.length > 0) {
        findings.push(
          makeFinding(
            "high",
            "WP_CONFIG",
            `Weak or placeholder WordPress salts in .env (${info.weak_salts.join(", ")})`,
            "One or more WordPress authentication keys in .env are shorter than 32 characters or use default placeholder strings, weakening cookie/nonce signing.",
            {
              resource: envPath,
              remediation:
                "Generate strong 64-character random salts (e.g. roots.io/salts.html) and update .env via Project > Remote Config.",
              metadata: { weak_keys: info.weak_salts },
            },
          ),
        );
      }
    } catch {
      // Skip if PHP CLI unavailable
    }

    return findings;
  }

  // ─── 2. Exposed Backup Archives, Migration Installers & Info Scripts ──────

  private async auditExposedWebrootArtifacts(
    exec: RemoteExec,
    rootPath: string,
  ): Promise<SecurityFinding[]> {
    const findings: SecurityFinding[] = [];
    const { stdout: layoutOut } = await exec.execute(
      `test -d ${shellQuote(`${rootPath}/web/wp`)} && echo bedrock || echo standard`,
      { timeout: 5_000 },
    );
    const webRoot =
      layoutOut.trim() === "bedrock" ? `${rootPath}/web` : rootPath;

    const findCmd = wrapIdlePriorityCommand(
      `find ${shellQuote(webRoot)} -maxdepth 2 \\( ` +
        `-iname "phpinfo.php" -o -iname "info.php" -o -iname "adminer*.php" ` +
        `-o -iname "dup-installer" -o -iname "*_archive.daf" ` +
        `-o -iname "wp-config.php.bak" -o -iname "wp-config.php~" -o -iname ".wp-config.php.swp" ` +
        `-o -iname "backup*.zip" -o -iname "backup*.tar.gz" -o -iname "site*.zip" -o -iname "db*.sql*" ` +
        `\\) 2>/dev/null | head -20`,
    );

    const { stdout } = await exec.execute(findCmd, { timeout: 15_000 });
    const hits = stdout
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);

    if (hits.length > 0) {
      findings.push(
        makeFinding(
          "critical",
          "EXPOSED_BACKUPS",
          `${hits.length} sensitive archive, installer, or debug file(s) exposed in webroot`,
          `Found publicly reachable backup/migration/debug artifact(s) in ${webRoot}: ${hits
            .map((h) => h.split("/").pop())
            .slice(0, 5)
            .join(", ")}. Leftover installers (such as Duplicator/Adminer/phpinfo) and archives allow full database/source theft or RCE.`,
          {
            resource: hits[0],
            remediation:
              "Move backup archives outside the public webroot and delete leftover installer/debug scripts immediately.",
            metadata: { files: hits },
          },
        ),
      );
    }

    return findings;
  }

  // ─── 3. Read-Only WordPress Database & Admin Baseline Audit ───────────────

  private async auditWordpressDatabaseReadOnly(
    exec: RemoteExec,
    rootPath: string,
    environmentId?: number,
    siteUrl?: string,
  ): Promise<SecurityFinding[]> {
    const findings: SecurityFinding[] = [];

    // Self-contained read-only PDO inspector: parses DB config via regex (never eval/include),
    // sets 5s PDO timeout, and executes bounded indexed SELECT queries only.
    const phpDbInspector = `
$docroot = rtrim($argv[1], '/');
$dirs = [$docroot, dirname($docroot)];
$host = ''; $user = ''; $pass = ''; $name = ''; $prefix = 'wp_';
foreach ($dirs as $d) {
  if (is_file($d.'/.env')) {
    foreach (@file($d.'/.env', FILE_IGNORE_NEW_LINES|FILE_SKIP_EMPTY_LINES)?:[] as $l) {
      $t = trim($l); if ($t===''||$t[0]==='#') continue;
      if (strpos($t,'=')===false) continue;
      list($k,$v) = explode('=',$t,2);
      $k = trim(preg_replace('/^export\\s+/','',$k));
      $v = trim($v," \\t\\n\\r\\"'");
      if ($k==='DB_HOST') $host=$v;
      if ($k==='DB_USER') $user=$v;
      if ($k==='DB_PASSWORD') $pass=$v;
      if ($k==='DB_NAME') $name=$v;
      if ($k==='DB_PREFIX'||$k==='table_prefix') $prefix=$v;
    }
  }
  if (($name===''||$user==='') && is_file($d.'/wp-config.php')) {
    $c = (string)@file_get_contents($d.'/wp-config.php');
    if (preg_match("/define\\s*\\(\\s*['\\"]DB_NAME['\\"]\\s*,\\s*['\\"]([^'\\"]+)['\\"]/",$c,$m)) $name=$m[1];
    if (preg_match("/define\\s*\\(\\s*['\\"]DB_USER['\\"]\\s*,\\s*['\\"]([^'\\"]+)['\\"]/",$c,$m)) $user=$m[1];
    if (preg_match("/define\\s*\\(\\s*['\\"]DB_PASSWORD['\\"]\\s*,\\s*['\\"]([^'\\"]*)['\\"]/",$c,$m)) $pass=$m[1];
    if (preg_match("/define\\s*\\(\\s*['\\"]DB_HOST['\\"]\\s*,\\s*['\\"]([^'\\"]+)['\\"]/",$c,$m)) $host=$m[1];
    if (preg_match('/\\$table_prefix\\s*=\\s*[\\'"]([^\\'"]+)[\\'"]/',$c,$m)) $prefix=$m[1];
  }
}
if ($name===''||$user===''||!extension_loaded('pdo_mysql')) { echo '{}'; exit(0); }
$port = '3306'; $h = $host ?: '127.0.0.1';
if (strpos($h,':')!==false) list($h,$port) = explode(':',$h,2);
$pdo = null;
foreach (array_unique([$h, $h==='localhost'?'127.0.0.1':'localhost']) as $tryH) {
  try {
    $pdo = new PDO("mysql:host={$tryH};port={$port};dbname={$name};charset=utf8mb4",$user,$pass,[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_TIMEOUT=>4]);
    break;
  } catch (Exception $e) {}
}
if (!$pdo) { echo '{}'; exit(0); }
try {
  $ps = $pdo->prepare("SELECT REPLACE(table_name,'options','') AS p FROM information_schema.tables WHERE table_schema=:db AND table_name LIKE '%options' LIMIT 1");
  $ps->execute(['db'=>$name]);
  $pr = $ps->fetch(PDO::FETCH_ASSOC);
  if ($pr && !empty($pr['p'])) $prefix = $pr['p'];
} catch (Exception $e) {}
if (!preg_match('/^[A-Za-z0-9_]+$/',$prefix)) { echo '{}'; exit(0); }
$opts = [];
$st = $pdo->query("SELECT option_name, option_value FROM \`{$prefix}options\` WHERE option_name IN ('users_can_register','default_role','siteurl','home') LIMIT 10");
foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) { $opts[$r['option_name']] = $r['option_value']; }
$admins = [];
$ust = $pdo->prepare("SELECT u.ID AS id, u.user_login AS login, u.user_email AS email, u.user_registered AS reg, m.meta_value AS caps FROM \`{$prefix}users\` u INNER JOIN \`{$prefix}usermeta\` m ON m.user_id=u.ID WHERE m.meta_key=:ck LIMIT 100");
$ust->execute(['ck'=>$prefix.'capabilities']);
foreach ($ust->fetchAll(PDO::FETCH_ASSOC) as $u) {
  if (stripos((string)$u['caps'],'"administrator"')!==false) {
    $admins[] = ['id'=>(int)$u['id'],'login'=>(string)$u['login'],'email'=>(string)$u['email'],'reg'=>(string)$u['reg']];
  }
}
$appPwUsers = [];
$apst = $pdo->query("SELECT u.user_login AS login, m.meta_value AS val FROM \`{$prefix}usermeta\` m INNER JOIN \`{$prefix}users\` u ON u.ID=m.user_id WHERE m.meta_key='_application_passwords' AND m.meta_value != 'a:0:{}' AND m.meta_value != '' LIMIT 50");
foreach ($apst->fetchAll(PDO::FETCH_ASSOC) as $ap) { $appPwUsers[] = (string)$ap['login']; }
$suspPosts = [];
$pst = $pdo->query("SELECT ID, post_title, post_content FROM \`{$prefix}posts\` WHERE post_status='publish' ORDER BY post_modified DESC LIMIT 100");
foreach ($pst->fetchAll(PDO::FETCH_ASSOC) as $p) {
  $content = (string)$p['post_content'];
  // Strip official WordPress oEmbed blocks (blockquote/iframe.wp-embedded-content + wp-embed.min.js) before skimmer inspection
  $sanitizedContent = preg_replace('/<iframe[^>]+class=[\'"][^\'"]*wp-embedded-content[^\'"]*[\'"][^>]*><\/iframe>/i', '', $content);
  $sanitizedContent = preg_replace('/<script[^>]+wp-embed\.min\.js[^>]*><\/script>/i', '', (string)$sanitizedContent);
  if (preg_match('/(<script[^>]+src=[\'"](https?:)?\/\/[^\'"]+[\'"]|String\.fromCharCode\s*\(|eval\s*\(\s*atob\s*\(|<iframe[^>]+(display\s*:\s*none|width=[\'"]0[\'"]|height=[\'"]0[\'"]))/i', (string)$sanitizedContent, $mm)) {
    if (stripos($mm[0],'youtube.com')===false && stripos($mm[0],'vimeo.com')===false && stripos($mm[0],'google')===false && stripos($mm[0],'cloudflare')===false && stripos($mm[0],'stripe.com')===false && stripos($mm[0],'platform.twitter.com')===false && stripos($mm[0],'instagram.com')===false && stripos($mm[0],'wp-embedded-content')===false && stripos($mm[0],'data-secret=')===false) {
      $suspPosts[] = ['id'=>(int)$p['ID'],'title'=>substr((string)$p['post_title'],0,80),'match'=>substr($mm[0],0,120)];
    }
  }
}
echo json_encode(['options'=>$opts,'admins'=>$admins,'app_pw_users'=>$appPwUsers,'suspicious_posts'=>$suspPosts]);
`;

    const { stdout } = await exec.execute(
      `timeout 10 php -r ${shellQuote(phpDbInspector)} ${shellQuote(rootPath)} 2>/dev/null || true`,
      { timeout: 14_000 },
    );

    const trimmed = stdout.trim();
    if (!trimmed.startsWith("{")) return findings;

    let data: {
      options?: Record<string, string>;
      admins?: Array<{
        id: number;
        login: string;
        email: string;
        reg: string;
      }>;
      app_pw_users?: string[];
      suspicious_posts?: Array<{ id: number; title: string; match: string }>;
    };
    try {
      data = JSON.parse(trimmed);
    } catch {
      return findings;
    }

    const opts = data.options ?? {};

    // 3a. Open registration with administrator default role (Critical privilege escalation)
    if (
      opts.users_can_register === "1" &&
      opts.default_role?.toLowerCase() === "administrator"
    ) {
      findings.push(
        makeFinding(
          "critical",
          "WP_DATABASE",
          "Public user registration grants Administrator privileges (default_role=administrator)",
          "WordPress wp_options has users_can_register=1 combined with default_role=administrator. Anyone on the internet can register an instant full-privilege admin account.",
          {
            resource: "wp_options:default_role",
            remediation:
              "Immediately disable open registration (wp option update users_can_register 0) and set default_role to subscriber.",
            metadata: {
              users_can_register: opts.users_can_register,
              default_role: opts.default_role,
            },
          },
        ),
      );
    }

    // 3b. Site URL hijacking check
    if (siteUrl && opts.siteurl) {
      try {
        const expectedHost = new URL(siteUrl).hostname.toLowerCase();
        const dbHost = new URL(opts.siteurl).hostname.toLowerCase();
        if (expectedHost && dbHost && expectedHost !== dbHost) {
          findings.push(
            makeFinding(
              "high",
              "WP_DATABASE",
              `Database siteurl (${dbHost}) differs from configured environment URL (${expectedHost})`,
              `wp_options.siteurl points to "${opts.siteurl}" instead of "${siteUrl}". Unexpected domain mismatches can indicate traffic-redirect hijacking or an incomplete environment search-replace.`,
              {
                resource: "wp_options:siteurl",
                remediation:
                  "Verify whether the domain difference is intentional. If unauthorized, restore siteurl/home and audit administrator accounts.",
                metadata: {
                  expected_url: siteUrl,
                  db_siteurl: opts.siteurl,
                  db_home: opts.home ?? null,
                },
              },
            ),
          );
        }
      } catch {
        // Ignore malformed URLs
      }
    }

    // 3c. Weak admin usernames & Backdated/Hidden Admin Snapshot Baseline
    const admins = data.admins ?? [];
    const weakAdmins = admins.filter((a) =>
      WEAK_ADMIN_USERNAMES.has(a.login.trim().toLowerCase()),
    );
    if (weakAdmins.length > 0) {
      findings.push(
        makeFinding(
          "medium",
          "WP_USERS",
          `Predictable WordPress administrator username(s): ${weakAdmins.map((a) => a.login).join(", ")}`,
          "Default usernames like 'admin' or 'test' remove half the work for credential-stuffing and brute-force bots.",
          {
            resource: `wp_users:${weakAdmins.map((a) => a.login).join(",")}`,
            remediation:
              "Create a new administrator account with a unique username, attribute posts to it, and remove the default 'admin' user.",
            metadata: {
              weak_usernames: weakAdmins.map((a) => ({
                id: a.id,
                login: a.login,
                email: a.email,
              })),
            },
          },
        ),
      );
    }

    if (
      environmentId &&
      admins.length > 0 &&
      typeof this.prisma.appSetting?.findUnique === "function"
    ) {
      const snapshotKey = `wp_admin_snapshot_env_${environmentId}`;
      try {
        const existingRow = await this.prisma.appSetting.findUnique({
          where: { key: snapshotKey },
        });
        const currentAppPwUsers = Array.from(new Set(data.app_pw_users ?? []));

        if (!existingRow?.value) {
          // Record initial known-good admin baseline silently
          const initial: AdminSnapshotRecord = {
            admins: admins.map((a) => ({
              id: a.id,
              login: a.login,
              email: a.email,
            })),
            appPasswordUsers: currentAppPwUsers,
            capturedAt: new Date().toISOString(),
          };
          if (typeof this.prisma.appSetting.upsert === "function") {
            await this.prisma.appSetting.upsert({
              where: { key: snapshotKey },
              create: { key: snapshotKey, value: JSON.stringify(initial) },
              update: { value: JSON.stringify(initial) },
            });
          }
        } else {
          const prev = JSON.parse(existingRow.value) as AdminSnapshotRecord;
          const prevLogins = new Set(
            (prev.admins ?? []).map((a) => a.login.toLowerCase()),
          );
          const addedAdmins = admins.filter(
            (a) => !prevLogins.has(a.login.toLowerCase()),
          );

          if (addedAdmins.length > 0) {
            const summaryList = addedAdmins
              .map((a) => `${a.login} (${a.email})`)
              .join(", ");
            findings.push(
              makeFinding(
                "critical",
                "WP_USERS",
                `New WordPress administrator account(s) added since baseline: ${addedAdmins.map((a) => a.login).join(", ")}`,
                `Detected ${addedAdmins.length} administrator account(s) in wp_usermeta that were not present in the environment baseline (catches SQL-injected and backdated admin accounts): ${summaryList}`,
                {
                  resource: `wp_users:${addedAdmins.map((a) => a.login).join(",")}`,
                  remediation:
                    "Verify with your team whether these administrator accounts were legitimately created. If unrecognized, delete them immediately and rotate credentials.",
                  metadata: {
                    added_admins: addedAdmins,
                    baseline_captured_at: prev.capturedAt,
                  },
                },
              ),
            );

            if (this.notificationsQueue) {
              await this.notificationsQueue
                .add(
                  JOB_TYPES.NOTIFICATION_SEND,
                  {
                    eventType: "security.new_privileged_user",
                    payload: {
                      environmentId,
                      targetName: siteUrl ?? `Environment #${environmentId}`,
                      message: `New WordPress admin account(s) detected: ${summaryList}`,
                    },
                  },
                  { removeOnComplete: 50, removeOnFail: 50 },
                )
                .catch(() => {});
            }
          }

          const prevAppPw = new Set(
            (prev.appPasswordUsers ?? []).map((u) => u.toLowerCase()),
          );
          const newAppPwUsers = currentAppPwUsers.filter(
            (u) => !prevAppPw.has(u.toLowerCase()),
          );
          if (newAppPwUsers.length > 0) {
            findings.push(
              makeFinding(
                "high",
                "WP_USERS",
                `New WordPress Application Password(s) created for: ${newAppPwUsers.join(", ")}`,
                "WordPress Application Passwords grant persistent REST API authentication that survives standard wp-login session resets — frequently abused by attackers for stealth persistence.",
                {
                  resource: `wp_usermeta:_application_passwords`,
                  remediation:
                    "Inspect User Profile > Application Passwords for these accounts and revoke any unrecognized tokens.",
                  metadata: { users: newAppPwUsers },
                },
              ),
            );
          }
        }
      } catch {
        // Ignore snapshot parse error
      }
    }

    // 3d. Database-stored JS Skimmers / Hidden Iframe Injection in recent posts
    const suspPosts = data.suspicious_posts ?? [];
    if (suspPosts.length > 0) {
      findings.push(
        makeFinding(
          "high",
          "WP_DATABASE",
          `Suspicious external script or hidden iframe pattern in ${suspPosts.length} published post(s)`,
          `Detected embedded third-party <script>, obfuscated JS (fromCharCode/atob), or hidden <iframe> in wp_posts content (common stored-XSS / Balada / Magecart skimmer indicator).`,
          {
            resource: `wp_posts:${suspPosts.map((p) => p.id).slice(0, 5).join(",")}`,
            remediation:
              "Review the flagged post IDs in WordPress editor (Code view) to verify whether the script/iframe was intentionally embedded.",
            metadata: { posts: suspPosts.slice(0, 10) },
          },
        ),
      );
    }

    return findings;
  }

  // ─── 4. External HTTP Headers, TLS Chain/Protocol, Cloaking & DNS ─────────

  private async auditExternalWebAndDnsPosture(
    rawSiteUrl: string,
    envType?: string,
  ): Promise<SecurityFinding[]> {
    const findings: SecurityFinding[] = [];
    let parsed: URL;
    try {
      parsed = new URL(rawSiteUrl);
    } catch {
      return findings;
    }

    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return findings;
    }

    const isProd = !envType || envType.toLowerCase().includes("prod");

    // 4a. Live HTTP Security Headers & Googlebot Cloaking Probe
    try {
      const normalRes = await fetch(parsed.toString(), {
        method: "GET",
        redirect: "follow",
        headers: {
          "User-Agent":
            "Mozilla/5.0 (compatible; BedrockForge-SecurityAudit/1.0)",
          Accept: "text/html",
        },
        signal: AbortSignal.timeout(10_000),
      });

      const headers = normalRes.headers;
      const missingHeaders: string[] = [];

      if (
        parsed.protocol === "https:" &&
        !headers.get("strict-transport-security")
      ) {
        missingHeaders.push("Strict-Transport-Security (HSTS)");
      }
      if (!headers.get("x-content-type-options")) {
        missingHeaders.push("X-Content-Type-Options (nosniff)");
      }
      const hasXfo = Boolean(headers.get("x-frame-options"));
      const csp = headers.get("content-security-policy") ?? "";
      const hasFrameAncestors = csp.toLowerCase().includes("frame-ancestors");
      if (!hasXfo && !hasFrameAncestors) {
        missingHeaders.push("X-Frame-Options / CSP frame-ancestors");
      }
      if (!headers.get("referrer-policy")) {
        missingHeaders.push("Referrer-Policy");
      }

      if (missingHeaders.length >= 2 && isProd) {
        findings.push(
          makeFinding(
            "low",
            "HTTP_HEADERS",
            `Missing ${missingHeaders.length} recommended HTTP security headers`,
            `Live visitor responses from ${parsed.origin} omit: ${missingHeaders.join(", ")}.`,
            {
              resource: parsed.origin,
              remediation:
                "Apply the 'Add Security Headers' hardening rule in Project > Security or configure HSTS, nosniff, and clickjacking headers at your reverse proxy / Cloudflare.",
              metadata: { missing_headers: missingHeaders },
            },
          ),
        );
      }

      const normalHtml = (await normalRes.text().catch(() => "")).slice(
        0,
        65_536,
      );

      // High-confidence Googlebot SEO spam cloaking comparison
      if (isProd && normalRes.ok && normalHtml.length > 200) {
        const botRes = await fetch(parsed.toString(), {
          method: "GET",
          redirect: "follow",
          headers: {
            "User-Agent":
              "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
            Accept: "text/html",
          },
          signal: AbortSignal.timeout(8_000),
        }).catch(() => null);

        if (botRes?.ok) {
          const botHtml = (await botRes.text().catch(() => "")).slice(
            0,
            65_536,
          );
          const spamPattern =
            /\b(viagra|cialis|casino\s+online|slot\s+gacor|toto\s+macau|replica\s+watches)\b/i;
          const metaRefreshExternal =
            /<meta[^>]+http-equiv=["']?refresh["']?[^>]+url=https?:\/\//i;

          const botHasSpam =
            (spamPattern.test(botHtml) && !spamPattern.test(normalHtml)) ||
            (metaRefreshExternal.test(botHtml) &&
              !metaRefreshExternal.test(normalHtml));

          if (botHasSpam) {
            findings.push(
              makeFinding(
                "critical",
                "MALWARE",
                "SEO spam cloaking detected (Googlebot receives different spam/redirect HTML)",
                "Requests using the Googlebot User-Agent received spam keywords or external meta-refresh redirects absent from regular visitor responses — a classic Japanese/Pharma SEO hack signature.",
                {
                  resource: parsed.origin,
                  remediation:
                    "Inspect index.php, wp-config.php, mu-plugins, and .htaccess for User-Agent conditional malware hooks.",
                },
              ),
            );
          }
        }
      }
    } catch {
      // Site unreachable externally (may be private/staging) — skip without failing scan
    }

    // 4b. Real TLS Certificate Chain & Protocol Security Validation
    if (parsed.protocol === "https:" && isProd) {
      const tlsCheck = await this.verifyTlsChainAndProtocol(
        parsed.hostname,
        parsed.port ? Number(parsed.port) : 443,
      );
      if (tlsCheck) {
        if (!tlsCheck.authorized && tlsCheck.authError) {
          findings.push(
            makeFinding(
              "high",
              "SSL_TLS",
              `SSL/TLS certificate trust verification failed (${tlsCheck.authError})`,
              `Visitors connecting to ${parsed.hostname} encounter a certificate validation error (${tlsCheck.authError}) due to an expired cert, missing intermediate chain, or hostname mismatch.`,
              {
                resource: `https://${parsed.hostname}`,
                remediation:
                  "Re-issue or renew the fullchain TLS certificate (including intermediate CA bundle) for this domain.",
                metadata: tlsCheck,
              },
            ),
          );
        } else if (
          tlsCheck.protocol &&
          (tlsCheck.protocol === "TLSv1" || tlsCheck.protocol === "TLSv1.1")
        ) {
          findings.push(
            makeFinding(
              "high",
              "SSL_TLS",
              `Deprecated TLS protocol negotiated (${tlsCheck.protocol})`,
              `Server negotiated obsolete ${tlsCheck.protocol}, which is vulnerable to downgrade and cipher attacks.`,
              {
                resource: `https://${parsed.hostname}`,
                remediation:
                  "Restrict web server SSLProtocols to TLSv1.2 and TLSv1.3 only.",
                metadata: tlsCheck,
              },
            ),
          );
        }
      }
    }

    // 4c. DNS Anti-Spoofing (SPF & DMARC) on root domain
    if (isProd && !/^\d+\.\d+\.\d+\.\d+$/.test(parsed.hostname)) {
      const hostParts = parsed.hostname.toLowerCase().split(".");
      if (hostParts.length >= 2 && hostParts[hostParts.length - 1] !== "local") {
        const apexDomain = hostParts.slice(-2).join(".");
        const [spfRecords, dmarcRecords] = await Promise.all([
          dnsPromises.resolveTxt(apexDomain).catch(() => [] as string[][]),
          dnsPromises
            .resolveTxt(`_dmarc.${apexDomain}`)
            .catch(() => [] as string[][]),
        ]);

        const flatSpf = spfRecords.map((chunks) => chunks.join(""));
        const spfEntry = flatSpf.find((txt) =>
          txt.toLowerCase().startsWith("v=spf1"),
        );
        const flatDmarc = dmarcRecords.map((chunks) => chunks.join(""));
        const dmarcEntry = flatDmarc.find((txt) =>
          txt.toLowerCase().startsWith("v=dmarc1"),
        );

        if (spfEntry && spfEntry.includes("+all")) {
          findings.push(
            makeFinding(
              "high",
              "DNS_SECURITY",
              `Insecure SPF record allows any server on the internet to spoof @${apexDomain} (+all)`,
              `The domain SPF record (${spfEntry}) ends with '+all', authorizing any IP worldwide to send phishing emails as @${apexDomain}.`,
              {
                resource: `dns:${apexDomain}`,
                remediation:
                  "Replace '+all' with '~all' (softfail) or '-all' (hardfail) in the domain's TXT SPF record.",
                metadata: { spf: spfEntry },
              },
            ),
          );
        } else if (!spfEntry || !dmarcEntry) {
          const missing = [
            !spfEntry ? "SPF" : null,
            !dmarcEntry ? "DMARC" : null,
          ].filter(Boolean);
          findings.push(
            makeFinding(
              "low",
              "DNS_SECURITY",
              `Domain ${apexDomain} is missing ${missing.join(" & ")} email anti-spoofing DNS record(s)`,
              `Without ${missing.join(" and ")}, attackers can spoof emails appearing to come from @${apexDomain}, harming brand reputation and WordPress transactional mail deliverability.`,
              {
                resource: `dns:${apexDomain}`,
                remediation: `Publish valid TXT ${missing.join(" and ")} records in DNS for ${apexDomain}.`,
                metadata: {
                  domain: apexDomain,
                  has_spf: Boolean(spfEntry),
                  has_dmarc: Boolean(dmarcEntry),
                },
              },
            ),
          );
        }
      }
    }

    return findings;
  }

  private verifyTlsChainAndProtocol(
    hostname: string,
    port: number,
  ): Promise<{
    authorized: boolean;
    authError: string | null;
    protocol: string | null;
  } | null> {
    return new Promise((resolve) => {
      const socket = tls.connect(
        {
          host: hostname,
          port,
          servername: hostname,
          rejectUnauthorized: false,
        },
        () => {
          const authorized = socket.authorized;
          const authError = socket.authorizationError
            ? String(socket.authorizationError)
            : null;
          const protocol = socket.getProtocol() ?? null;
          socket.destroy();
          resolve({ authorized, authError, protocol });
        },
      );
      socket.on("error", () => {
        socket.destroy();
        resolve(null);
      });
      socket.setTimeout(8_000, () => {
        socket.destroy();
        resolve(null);
      });
    });
  }
}
