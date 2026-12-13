import { Processor, WorkerHost, InjectQueue } from "@nestjs/bullmq";
import { Logger, Optional } from "@nestjs/common";
import { DelayedError, Job, Queue } from "bullmq";
import { join, dirname } from "path";
import { PrismaService } from "../../prisma/prisma.service";
import { SshKeyService } from "../../services/ssh-key.service";
import { StepTracker } from "../../services/step-tracker";
import { createRemoteExecutor } from "@bedrock-forge/remote-executor";
import { QUEUES, JOB_TYPES, DEFAULT_JOB_OPTIONS } from "@bedrock-forge/shared";
import { ConfigService } from "@nestjs/config";
import { randomUUID } from "crypto";
import {
  shellQuote,
  pushRemoteScript,
  resolveWpCorePath,
  resolveSitePhpBinary,
  fixCyberPanelOwnership,
  WpCliBuilder,
} from "../../utils/processor-utils";
import {
  checkSiteHealth,
  describeHealth,
  type SiteHealthResult,
} from "../../utils/site-health";
import { acquireEnvLockOrDefer, type EnvLockHandle } from "../../utils/env-lock";

const MUTATING_WP_ACTIONS = new Set<string>([
  JOB_TYPES.WP_FIX_ACTION,
  JOB_TYPES.WP_DEBUG_TOGGLE,
  JOB_TYPES.WP_DEBUG_REVERT,
  JOB_TYPES.WP_CLEANUP,
  JOB_TYPES.WP_CORE_UPDATE,
  JOB_TYPES.WP_MAINTENANCE_MODE,
]);

export function parseWpVersion(stdout: string): string {
  // Strip ANSI color escape codes
  const cleaned = stdout.replace(/\x1b\[[0-9;]*m/g, "").trim();
  const versionLines = cleaned.split("\n").map((l) => l.trim()).filter(Boolean);

  // WordPress major versions have been 4–10 historically. Any "version" outside
  // this range is almost certainly a PHP, MySQL, or other tool version number
  // that leaked through WP-CLI output (common on CyberPanel with lsphp).
  const isPlausibleWpVersion = (v: string): boolean => {
    const major = parseInt(v.split(".")[0], 10);
    return major >= 4 && major <= 10;
  };

  // Check for $wp_version = '6.5.2'; format from version.php
  for (const line of versionLines) {
    const phpMatch = line.match(/\$wp_version\s*=\s*['"]([^'"]+)['"]/);
    if (phpMatch && isPlausibleWpVersion(phpMatch[1])) return phpMatch[1].trim();
  }

  // Check for clean semantic version lines
  const matched = versionLines.find((l) =>
    /^\d+\.\d+(?:\.\d+)?(?:-[a-zA-Z0-9.-]+)?$/.test(l) && isPlausibleWpVersion(l),
  );
  if (matched) return matched;

  // Search inside lines for semver pattern but guard against PHP/MySQL/tool versions
  for (const line of versionLines) {
    const semverMatch = line.match(/\b(\d+\.\d+(?:\.\d+)?(?:-[a-zA-Z0-9.-]+)?)\b/);
    if (
      semverMatch &&
      isPlausibleWpVersion(semverMatch[1]) &&
      !line.toLowerCase().includes("php") &&
      !line.toLowerCase().includes("mysql") &&
      !line.toLowerCase().includes("mariadb") &&
      !line.toLowerCase().includes("lsphp") &&
      !line.toLowerCase().includes("error") &&
      !line.toLowerCase().includes("warning") &&
      !line.toLowerCase().includes("notice")
    ) {
      return semverMatch[1];
    }
  }

  return "";
}

export function parseWpUpdatesJson(stdout: string): unknown[] {
  const stdoutTrimmed = stdout.trim();
  const jsonStartIndex = stdoutTrimmed.indexOf("[");
  const jsonEndIndex = stdoutTrimmed.lastIndexOf("]");
  if (
    jsonStartIndex !== -1 &&
    jsonEndIndex !== -1 &&
    jsonEndIndex > jsonStartIndex
  ) {
    const jsonContent = stdoutTrimmed.substring(
      jsonStartIndex,
      jsonEndIndex + 1,
    );
    return JSON.parse(jsonContent) as unknown[];
  }
  return JSON.parse(stdoutTrimmed) as unknown[];
}

export interface WpFixActionPayload {
  environmentId: number;
  jobExecutionId: number;
  action:
    | "flush_rewrite"
    | "clear_cache"
    | "fix_permissions"
    | "disable_plugins"
    | "enable_plugins";
}

export interface WpDebugTogglePayload {
  environmentId: number;
  jobExecutionId: number;
  enabled: boolean;
  revertAfterMinutes?: number;
}

export interface WpCleanupPayload {
  environmentId: number;
  jobExecutionId: number;
  dryRun?: boolean;
  keepRevisions?: number;
}

export interface WpLogsPayload {
  environmentId: number;
  jobExecutionId: number;
  type: "debug" | "php" | "nginx" | "apache";
  lines?: number;
}

export interface WpCronPayload {
  environmentId: number;
  jobExecutionId: number;
}

export interface WpCoreCheckPayload {
  environmentId: number;
  jobExecutionId: number;
}

export interface WpCoreUpdatePayload {
  environmentId: number;
  jobExecutionId: number;
  targetVersion?: string;
  syncLockfile?: boolean;
}

export interface ComposerLockMismatch {
  pkg: string;
  required: string;
  locked: string;
}

const STANDARD_COMPOSER_HOSTS = new Set([
  "wpackagist.org",
  "repo.packagist.org",
  "packagist.org",
  "github.com",
]);

export function parseUnreachableComposerRepo(output: string): {
  isNetworkError: boolean;
  host: string | null;
} {
  const collapsed = output.replace(/\r?\n\s*/g, "");
  const spaced = output.replace(/\s+/g, " ");
  const isNetworkError = [collapsed, spaced].some((haystack) =>
    /(?:curl error (?:6|7|28)|could not resolve host|http\/2\s+52[0-9]|packages\.json.*could not be downloaded)/i.test(
      haystack,
    ),
  );
  if (!isNetworkError) {
    return { isNetworkError: false, host: null };
  }
  for (const haystack of [collapsed, spaced]) {
    const urlMatch = haystack.match(
      /while downloading https?:\/\/([a-zA-Z0-9.-]+)\/[^\s]*packages\.json/i,
    );
    if (urlMatch?.[1]) {
      return { isNetworkError: true, host: urlMatch[1].toLowerCase() };
    }
    const hostMatch = haystack.match(/Could not resolve host:\s*([a-zA-Z0-9.-]+)/i);
    if (hostMatch?.[1]) {
      return { isNetworkError: true, host: hostMatch[1].toLowerCase() };
    }
  }
  return { isNetworkError: true, host: null };
}

function getRepoHostname(repo: unknown): string | null {
  if (!repo || typeof repo !== "object" || Array.isArray(repo)) return null;
  const rawUrl = (repo as { url?: unknown }).url;
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return null;
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function parseComposerLockMismatchPackages(
  output: string,
): ComposerLockMismatch[] {
  const results: ComposerLockMismatch[] = [];
  const seen = new Set<string>();
  const pattern =
    /Root composer\.json requires ([^\s]+) ([^,\s]+).*?fixed to ([^\s]+) \(lock file version\) by a partial update/gs;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(output)) !== null) {
    const pkg = match[1].trim();
    if (!pkg || seen.has(pkg)) continue;
    seen.add(pkg);
    results.push({
      pkg,
      required: match[2].trim(),
      locked: match[3].trim(),
    });
  }
  return results;
}

export function computeTargetCoreConstraint(
  currentConstraint: string | undefined,
  targetVersion: string,
): string | null {
  const target = targetVersion.trim().replace(/^v/i, "");
  const match = target.match(/^(\d+)\.(\d+)(?:\.(\d+))?(?:-(.+))?$/);
  if (!match) return null;
  const targetMajor = parseInt(match[1], 10);
  const targetMinor = parseInt(match[2], 10);
  const isPreRelease = Boolean(match[4]);

  const current = (currentConstraint ?? "").trim();
  if (current === "*" || current === target) {
    return null;
  }

  // If current constraint is a caret range for the same major >= target major, keep it
  const caretMatch = current.match(/^\^(\d+)(?:\.(\d+))?/);
  if (caretMatch && !isPreRelease) {
    const curMajor = parseInt(caretMatch[1], 10);
    const curMinor = parseInt(caretMatch[2] ?? "0", 10);
    if (
      curMajor === targetMajor &&
      (targetMajor > 0 ? curMinor <= targetMinor : curMinor === targetMinor)
    ) {
      return null;
    }
  }

  if (isPreRelease) {
    return target;
  }
  return `^${targetMajor}.${targetMinor}`;
}

export interface WpMaintenanceModePayload {
  environmentId: number;
  jobExecutionId: number;
  enabled: boolean;
  revertAfterMinutes?: number;
  message?: string;
}

@Processor(QUEUES.WP_ACTIONS, { concurrency: 2 })
export class WpActionsProcessor extends WorkerHost {
  private readonly logger = new Logger(WpActionsProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly sshKey: SshKeyService,
    @Optional()
    @InjectQueue(QUEUES.WP_ACTIONS)
    private readonly wpActionsQueue?: Queue,
  ) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    const data = job.data as { environmentId?: number } | undefined;
    let envLock: EnvLockHandle | null = null;
    if (
      MUTATING_WP_ACTIONS.has(job.name) &&
      typeof data?.environmentId === "number"
    ) {
      envLock = await acquireEnvLockOrDefer({
        queue: this.wpActionsQueue,
        job,
        environmentId: data.environmentId,
        logger: this.logger,
      });
    }

    try {
      switch (job.name) {
        case JOB_TYPES.WP_FIX_ACTION:
          return await this.processFixAction(job);
        case JOB_TYPES.WP_DEBUG_TOGGLE:
          return await this.processDebugToggle(job);
        case JOB_TYPES.WP_DEBUG_REVERT:
          return await this.processDebugRevert(job);
        case JOB_TYPES.WP_LOGS_FETCH:
          return await this.processLogsFetch(job);
        case JOB_TYPES.WP_CRON_LIST:
          return await this.processCronList(job);
        case JOB_TYPES.WP_CLEANUP:
          return await this.processCleanup(job);
        case JOB_TYPES.WP_CORE_CHECK:
          return await this.processCoreCheck(job);
        case JOB_TYPES.WP_CORE_UPDATE:
          return await this.processCoreUpdate(job);
        case JOB_TYPES.WP_MAINTENANCE_MODE:
          return await this.processMaintenanceMode(job);
        default:
          throw new Error(`Unknown wp-actions job type: ${job.name}`);
      }
    } catch (err) {
      if (err instanceof DelayedError) {
        throw err;
      }
      throw err;
    } finally {
      if (envLock) {
        await envLock.release();
      }
    }
  }

  private async processFixAction(job: Job): Promise<unknown> {
    const { environmentId, jobExecutionId, action } =
      job.data as WpFixActionPayload;
    const tracker = await StepTracker.start(
      this.prisma,
      jobExecutionId,
      this.logger,
      job,
    );
    try {
      await tracker.track({
        step: `WP action: ${action}`,
        level: "info",
        detail: `env=${environmentId}`,
      });
      const { executor, env } = await this.connectToEnv(environmentId, tracker);
      await job.updateProgress(20);
      const scriptsPath = this.config.get<string>("scriptsPath")!;
      const remoteScript = `/tmp/wp_actions_${job.id}.php`;
      await pushRemoteScript(
        executor,
        join(scriptsPath, "wp-actions.php"),
        remoteScript,
      );
      await job.updateProgress(40);
      const wpPath = await this.resolveWpPath(executor, env.root_path ?? "");
      const wpCli = await WpCliBuilder.create(executor, wpPath);
      const phpCmd = wpCli.lsphpBin ? shellQuote(wpCli.lsphpBin) : "php";
      const envPrefix = wpCli.lsphpBin
        ? `env WP_CLI_PHP=${shellQuote(wpCli.lsphpBin)}`
        : "";
      const cmd =
        [envPrefix, phpCmd, shellQuote(remoteScript)]
          .filter(Boolean)
          .join(" ") +
        ` --docroot=${shellQuote(env.root_path ?? "")} --wp-path=${shellQuote(wpPath)} --action=${shellQuote(action)}`;
      const t0 = Date.now();
      let result;
      try {
        result = await executor.execute(cmd, { timeout: 60_000 });
      } finally {
        await executor
          .execute(`rm -f ${shellQuote(remoteScript)}`, { timeout: 5_000 })
          .catch(() => {});
      }
      const parsed = safeJsonParse(result.stdout);
      await tracker.trackCommand(
        "wp-actions.php",
        cmd,
        result,
        Date.now() - t0,
      );
      if (result.code !== 0) {
        throw new Error(
          `wp-actions.php failed (exit ${result.code}): ${result.stderr || result.stdout}`,
        );
      }
      await job.updateProgress(100);
      await tracker.complete({ executionLog: parsed ?? {} });
      return parsed;
    } catch (err: unknown) {
      await tracker.fail(err, `wp:fix-action(${action})`);
      throw err;
    }
  }

  private async processDebugToggle(job: Job): Promise<unknown> {
    const { environmentId, jobExecutionId, enabled, revertAfterMinutes } =
      job.data as WpDebugTogglePayload;
    const tracker = await StepTracker.start(
      this.prisma,
      jobExecutionId,
      this.logger,
      job,
    );
    try {
      await tracker.track({
        step: `WP Debug: ${enabled ? "enable" : "disable"}`,
        level: "info",
      });
      const { executor, env } = await this.connectToEnv(environmentId, tracker);
      await job.updateProgress(20);
      const scriptsPath = this.config.get<string>("scriptsPath")!;
      const remoteScript = `/tmp/wp_debug_${job.id}.php`;
      await pushRemoteScript(
        executor,
        join(scriptsPath, "wp-debug.php"),
        remoteScript,
      );
      const actionArg = enabled ? "enable" : "disable";
      const cmd = `php ${shellQuote(remoteScript)} --docroot=${shellQuote(env.root_path ?? "")} --action=${actionArg}`;
      let result;
      try {
        result = await executor.execute(cmd, { timeout: 30_000 });
      } finally {
        await executor
          .execute(`rm -f ${shellQuote(remoteScript)}`, { timeout: 5_000 })
          .catch(() => {});
      }
      const parsed = safeJsonParse(result.stdout);
      await tracker.trackCommand("wp-debug.php", cmd, result, 0);
      if (enabled && revertAfterMinutes && revertAfterMinutes > 0) {
        const { Queue } = await import("bullmq");
        const redisUrl = this.config.get<string>("redis.url")!;
        const wpActionsQueue = new Queue(QUEUES.WP_ACTIONS, {
          connection: { url: redisUrl },
        });
        const revertExec = await this.prisma.jobExecution.create({
          data: {
            queue_name: QUEUES.WP_ACTIONS,
            job_type: JOB_TYPES.WP_DEBUG_REVERT,
            bull_job_id: randomUUID(),
            environment_id: BigInt(environmentId),
            status: "queued",
            payload: {
              environmentId,
              scheduledAt: new Date().toISOString(),
            } as object,
          },
        });
        await wpActionsQueue.add(
          JOB_TYPES.WP_DEBUG_REVERT,
          {
            environmentId,
            jobExecutionId: Number(revertExec.id),
            enabled: false,
          },
          { ...DEFAULT_JOB_OPTIONS, delay: revertAfterMinutes * 60 * 1000 },
        );
        await wpActionsQueue.close();
        await tracker.track({
          step: `Auto-revert scheduled in ${revertAfterMinutes}m`,
          level: "info",
        });
      }
      await job.updateProgress(100);
      await tracker.complete({ executionLog: parsed ?? {} });
      return parsed;
    } catch (err: unknown) {
      await tracker.fail(err, "wp:debug-toggle");
      throw err;
    }
  }

  private async processDebugRevert(job: Job): Promise<unknown> {
    return this.processDebugToggle(job);
  }

  private async processLogsFetch(job: Job): Promise<unknown> {
    const { environmentId, jobExecutionId, type, lines } =
      job.data as WpLogsPayload;
    const tracker = await StepTracker.start(
      this.prisma,
      jobExecutionId,
      this.logger,
      job,
    );
    try {
      await tracker.track({ step: `WP Logs: ${type}`, level: "info" });
      const { executor, env } = await this.connectToEnv(environmentId, tracker);
      await job.updateProgress(20);
      const scriptsPath = this.config.get<string>("scriptsPath")!;
      const remoteScript = `/tmp/wp_logs_${job.id}.php`;
      await pushRemoteScript(
        executor,
        join(scriptsPath, "wp-logs.php"),
        remoteScript,
      );
      const linesArg = lines ?? 100;
      const cmd = `php ${shellQuote(remoteScript)} --docroot=${shellQuote(env.root_path ?? "")} --type=${shellQuote(type)} --lines=${linesArg}`;
      let result;
      try {
        result = await executor.execute(cmd, { timeout: 30_000 });
      } finally {
        await executor
          .execute(`rm -f ${shellQuote(remoteScript)}`, { timeout: 5_000 })
          .catch(() => {});
      }
      const parsed = safeJsonParse(result.stdout);
      await job.updateProgress(100);
      await tracker.complete({ executionLog: parsed ?? {} });
      return parsed;
    } catch (err: unknown) {
      await tracker.fail(err, "wp:logs-fetch");
      throw err;
    }
  }

  private async processCronList(job: Job): Promise<unknown> {
    const { environmentId, jobExecutionId } = job.data as WpCronPayload;
    const tracker = await StepTracker.start(
      this.prisma,
      jobExecutionId,
      this.logger,
      job,
    );
    try {
      await tracker.track({ step: "WP Cron: list", level: "info" });
      const { executor, env } = await this.connectToEnv(environmentId, tracker);
      await job.updateProgress(20);
      const scriptsPath = this.config.get<string>("scriptsPath")!;
      const remoteScript = `/tmp/wp_cron_${job.id}.php`;
      await pushRemoteScript(
        executor,
        join(scriptsPath, "wp-cron.php"),
        remoteScript,
      );
      const cmd = `php ${shellQuote(remoteScript)} --docroot=${shellQuote(env.root_path ?? "")}`;
      let result;
      try {
        result = await executor.execute(cmd, { timeout: 30_000 });
      } finally {
        await executor
          .execute(`rm -f ${shellQuote(remoteScript)}`, { timeout: 5_000 })
          .catch(() => {});
      }
      const parsed = safeJsonParse(result.stdout);
      await job.updateProgress(100);
      await tracker.complete({ executionLog: parsed ?? {} });
      return parsed;
    } catch (err: unknown) {
      await tracker.fail(err, "wp:cron-list");
      throw err;
    }
  }

  private async processCleanup(job: Job): Promise<unknown> {
    const { environmentId, jobExecutionId, dryRun, keepRevisions } =
      job.data as WpCleanupPayload;
    const tracker = await StepTracker.start(
      this.prisma,
      jobExecutionId,
      this.logger,
      job,
    );
    try {
      await tracker.track({
        step: `WP Cleanup (dry=${dryRun ?? false})`,
        level: "info",
      });
      const { executor, env } = await this.connectToEnv(environmentId, tracker);
      await job.updateProgress(20);
      const scriptsPath = this.config.get<string>("scriptsPath")!;
      const remoteScript = `/tmp/wp_cleanup_${job.id}.php`;
      await pushRemoteScript(
        executor,
        join(scriptsPath, "wp-cleanup.php"),
        remoteScript,
      );
      const dryRunArg = dryRun ? " --dry-run" : "";
      const keepRevisionsArg =
        keepRevisions != null ? ` --keep-revisions=${keepRevisions}` : "";
      const cmd = `php ${shellQuote(remoteScript)} --docroot=${shellQuote(env.root_path ?? "")}${dryRunArg}${keepRevisionsArg}`;
      const t0 = Date.now();
      let result;
      try {
        result = await executor.execute(cmd, { timeout: 120_000 });
      } finally {
        await executor
          .execute(`rm -f ${shellQuote(remoteScript)}`, { timeout: 5_000 })
          .catch(() => {});
      }
      const parsed = safeJsonParse(result.stdout);
      await tracker.trackCommand(
        "wp-cleanup.php",
        cmd,
        result,
        Date.now() - t0,
      );
      await job.updateProgress(100);
      await tracker.complete({ executionLog: parsed ?? {} });
      return parsed;
    } catch (err: unknown) {
      await tracker.fail(err, "wp:cleanup");
      throw err;
    }
  }

  private async processCoreCheck(job: Job): Promise<unknown> {
    const { environmentId, jobExecutionId } = job.data as WpCoreCheckPayload;
    const tracker = await StepTracker.start(
      this.prisma,
      jobExecutionId,
      this.logger,
      job,
    );
    try {
      await tracker.track({
        step: "WP Core: check version",
        level: "info",
        detail: `env=${environmentId}`,
      });
      const { executor, env } = await this.connectToEnv(environmentId, tracker);
      await job.updateProgress(20);
      const wpPath = await this.resolveWpPath(executor, env.root_path ?? "");
      const wpCli = await WpCliBuilder.create(executor, wpPath);

      let currentVersion = "";
      const versionResult = await executor.execute(
        wpCli.buildCommand("core version --skip-plugins --skip-themes"),
        { timeout: 30_000 },
      );

      if (versionResult.code === 0 && versionResult.stdout.trim()) {
        currentVersion = parseWpVersion(versionResult.stdout);
      }

      // Fallback: Check version directly from filesystem if WP-CLI failed or returned empty
      if (!currentVersion) {
        const rootPath = env.root_path ?? "";
        const versionFiles = [
          `${wpPath}/wp-includes/version.php`,
          `${rootPath}/web/wp/wp-includes/version.php`,
          `${rootPath}/wp-includes/version.php`,
        ];
        for (const vf of versionFiles) {
          // Use exact PHP variable assignment pattern to avoid matching partial lines
          const catRes = await executor.execute(`grep -sE '^\\$wp_version\\s*=' ${shellQuote(vf)} || true`);
          if (catRes.stdout.trim()) {
            currentVersion = parseWpVersion(catRes.stdout);
            if (currentVersion) break;
          }
        }

        // Check composer.lock for roots/wordpress or johnpbloch/wordpress-core
        if (!currentVersion) {
          const cleanRoot = rootPath.replace(/\/+$/, "");
          const lockCandidates = [
            `${cleanRoot}/composer.lock`,
            `${dirname(cleanRoot)}/composer.lock`,
          ];
          for (const lockFile of lockCandidates) {
            const compLockRes = await executor.execute(
              `grep -A 3 -B 1 '"name": "roots/wordpress"' ${shellQuote(lockFile)} 2>/dev/null || grep -A 3 -B 1 '"name": "johnpbloch/wordpress-core"' ${shellQuote(lockFile)} 2>/dev/null || true`,
            );
            if (compLockRes.stdout.trim()) {
              const compMatch = compLockRes.stdout.match(
                /"version":\s*"([^"]+)"/,
              );
              if (compMatch) {
                currentVersion = parseWpVersion(compMatch[1]);
                if (currentVersion) break;
              }
            }
          }
        }
      }

      if (!currentVersion) {
        throw new Error(
          `wp core version failed: unable to detect installed WordPress version (exit ${versionResult.code}): ${versionResult.stderr || "version.php not found"}`,
        );
      }

      let updates: unknown[] = [];
      try {
        const checkResult = await executor.execute(
          wpCli.buildCommand(
            "core check-update --format=json --skip-plugins --skip-themes",
          ),
          { timeout: 30_000 },
        );
        updates = parseWpUpdatesJson(checkResult.stdout) as unknown[];
      } catch {
        // Assume up-to-date or no updates reachable
        updates = [];
      }

      const result = { current_version: currentVersion, updates };
      await tracker.track({
        step: "WP Core check complete",
        level: "info",
        detail: `version=${currentVersion} updates=${updates.length}`,
      });
      await job.updateProgress(100);
      await tracker.complete({ executionLog: result as object });
      return result;
    } catch (err: unknown) {
      await tracker.fail(err, "wp:core-check");
      throw err;
    }
  }

  private async processCoreUpdate(job: Job): Promise<unknown> {
    const { environmentId, jobExecutionId, targetVersion, syncLockfile } =
      job.data as WpCoreUpdatePayload;
    const tracker = await StepTracker.start(
      this.prisma,
      jobExecutionId,
      this.logger,
      job,
    );
    try {
      await tracker.track({
        step: "WP Core: update",
        level: "info",
        detail: `env=${environmentId}${targetVersion ? ` target=${targetVersion}` : ""}`,
      });
      const { executor, env } = await this.connectToEnv(environmentId, tracker);
      await job.updateProgress(20);
      const wpPath = await this.resolveWpPath(executor, env.root_path ?? "");
      const wpCli = await WpCliBuilder.create(executor, wpPath);
      // Step 1: Update core files (via Composer on Bedrock when roots/wordpress is managed, else wp core update)
      const cleanRoot = (env.root_path ?? "").replace(/\/+$/, "");
      let composerDir: string | null = null;
      let corePkgName: string | null = null;
      let parsedComposer: Record<string, unknown> | null = null;

      if (cleanRoot) {
        const probeCmd =
          `for cf in ${shellQuote(`${cleanRoot}/composer.json`)} ${shellQuote(`${dirname(cleanRoot)}/composer.json`)}; do ` +
          `if [ -f "$cf" ]; then echo "FILE:$cf"; cat "$cf"; break; fi; done`;
        const probeRes = await executor
          .execute(probeCmd, { timeout: 10_000 })
          .catch(() => null);
        const stdout = probeRes?.stdout ?? "";
        const fileLine = stdout
          .split(/\r?\n/)
          .find((l) => l.startsWith("FILE:"));
        if (fileLine) {
          const jsonText = stdout.slice(stdout.indexOf("\n") + 1);
          try {
            const parsed = JSON.parse(jsonText) as Record<string, unknown>;
            const req =
              parsed.require &&
              typeof parsed.require === "object" &&
              !Array.isArray(parsed.require)
                ? (parsed.require as Record<string, string>)
                : {};
            if (req["roots/wordpress"]) {
              composerDir = dirname(fileLine.slice(5).trim());
              corePkgName = "roots/wordpress";
              parsedComposer = parsed;
            } else if (req["johnpbloch/wordpress-core"]) {
              composerDir = dirname(fileLine.slice(5).trim());
              corePkgName = "johnpbloch/wordpress-core";
              parsedComposer = parsed;
            }
          } catch {
            // Invalid composer.json — fall back to standard wp core update
          }
        }
      }

      const baselineHealth = env.url
        ? await this.checkHealth(env.url).catch(() => null)
        : null;
      if (baselineHealth) {
        await tracker.track({
          step: "Pre-update site health check",
          level: baselineHealth.healthy ? "info" : "warn",
          detail: describeHealth(baselineHealth),
        });
      }

      let updateResult: { code: number; stdout: string; stderr: string };
      const t0 = Date.now();
      let snapDir: string | null = null;

      const restoreSnapshot = async (): Promise<void> => {
        if (!snapDir || !composerDir) return;
        await executor
          .execute(
            `cp ${shellQuote(`${snapDir}/composer.json`)} ${shellQuote(`${composerDir}/composer.json`)} && ` +
              `( [ -f ${shellQuote(`${snapDir}/composer.lock`)} ] && cp ${shellQuote(`${snapDir}/composer.lock`)} ${shellQuote(`${composerDir}/composer.lock`)} || rm -f ${shellQuote(`${composerDir}/composer.lock`)} )`,
            { timeout: 15_000 },
          )
          .catch(() => {});
      };

      try {
        if (composerDir && corePkgName) {
          await tracker.track({
            step: `Updating Bedrock Core via Composer (${corePkgName})`,
            level: "info",
            detail: composerDir,
          });
          snapDir = `/tmp/bf_core_snap_${String(job.id ?? Date.now()).replace(/[^A-Za-z0-9_-]/g, "_")}`;
          await executor.execute(
            `mkdir -p ${shellQuote(snapDir)} && ` +
              `cp ${shellQuote(`${composerDir}/composer.json`)} ${shellQuote(`${snapDir}/composer.json`)} && ` +
              `( [ -f ${shellQuote(`${composerDir}/composer.lock`)} ] && cp ${shellQuote(`${composerDir}/composer.lock`)} ${shellQuote(`${snapDir}/composer.lock`)} || true )`,
            { timeout: 15_000 },
          );

          const writeComposerJson = async (data: Record<string, unknown>) => {
            await executor.execute(
              `printf '%s\\n' ${shellQuote(JSON.stringify(data, null, 2))} > ${shellQuote(`${composerDir}/composer.json`)}`,
              { timeout: 10_000 },
            );
          };

          if (targetVersion && parsedComposer) {
            const req = parsedComposer.require as Record<string, string>;
            const nextConstraint = computeTargetCoreConstraint(
              req[corePkgName],
              targetVersion,
            );
            if (nextConstraint) {
              await tracker.track({
                step: `Updating ${corePkgName} constraint for v${targetVersion}`,
                level: "info",
                detail: `${req[corePkgName]} → ${nextConstraint}`,
              });
              req[corePkgName] = nextConstraint;
              await writeComposerJson(parsedComposer);
            }
          }

          const composerBin = await this.resolveComposerInvocation(
            executor,
            composerDir,
            wpCli.lsphpBin,
          );
          const buildComposerUpdateCmd = (packages: string[]) =>
            `cd ${shellQuote(composerDir!)} && COMPOSER_ALLOW_SUPERUSER=1 COMPOSER_NO_INTERACTION=1 COMPOSER_PROCESS_TIMEOUT=300 ` +
            `${composerBin} update ${packages.map(shellQuote).join(" ")} --with-all-dependencies --no-dev --prefer-dist --optimize-autoloader 2>&1`;

          const bypassedHosts = new Set<string>();
          const temporarilyBypassedRepos = async (): Promise<string[]> => {
            if (!parsedComposer || !Array.isArray(parsedComposer.repositories)) {
              return [];
            }
            const origRepos = parsedComposer.repositories as unknown[];
            const activeCustomHosts = origRepos
              .map(getRepoHostname)
              .filter(
                (h): h is string =>
                  h !== null && !STANDARD_COMPOSER_HOSTS.has(h) && !bypassedHosts.has(h),
              );
            if (activeCustomHosts.length === 0) return [];
            return activeCustomHosts;
          };

          const runCoreComposer = async (packages: string[]) => {
            let cmd = buildComposerUpdateCmd(packages);
            let res = await executor.execute(cmd, { timeout: 5 * 60_000 });
            await tracker.trackCommand(
              `composer update ${packages.join(" ")}`,
              cmd,
              res,
              Date.now() - t0,
            );

            if (res.code !== 0 && parsedComposer && Array.isArray(parsedComposer.repositories)) {
              const netErr = parseUnreachableComposerRepo(`${res.stdout}\n${res.stderr}`);
              if (netErr.isNetworkError) {
                const candidateHosts = await temporarilyBypassedRepos();
                const hostsToBypass = netErr.host && !STANDARD_COMPOSER_HOSTS.has(netErr.host)
                  ? [netErr.host]
                  : candidateHosts;
                const origRepos = [...(parsedComposer.repositories as unknown[])];
                const filteredRepos = origRepos.filter((repo) => {
                  const host = getRepoHostname(repo);
                  return !host || !hostsToBypass.includes(host);
                });
                if (filteredRepos.length < origRepos.length) {
                  for (const h of hostsToBypass) bypassedHosts.add(h);
                  await tracker.track({
                    step: "Unreachable custom repository temporarily bypassed",
                    level: "warn",
                    detail: `Bypassed during core update: ${hostsToBypass.join(", ")}. Migrate custom packages off unreachable repositories.`,
                  });
                  parsedComposer.repositories = filteredRepos;
                  try {
                    await writeComposerJson(parsedComposer);
                    cmd = buildComposerUpdateCmd(packages);
                    res = await executor.execute(cmd, { timeout: 5 * 60_000 });
                    await tracker.trackCommand(
                      `composer update ${packages.join(" ")} (bypassed unreachable repo)`,
                      cmd,
                      res,
                      Date.now() - t0,
                    );
                  } finally {
                    parsedComposer.repositories = origRepos;
                    await writeComposerJson(parsedComposer);
                  }
                }
              }
            }
            return res;
          };

          updateResult = await runCoreComposer([corePkgName]);

          if (updateResult.code !== 0) {
            const combinedOut = `${updateResult.stdout}\n${updateResult.stderr}`;
            const mismatches = parseComposerLockMismatchPackages(combinedOut);
            if (mismatches.length > 0 && syncLockfile) {
              const syncPkgs = [
                corePkgName,
                ...mismatches.map((m) => m.pkg),
              ];
              await tracker.track({
                step: "Retrying Composer update with drifted lockfile packages",
                level: "warn",
                detail: syncPkgs.join(", "),
              });
              updateResult = await runCoreComposer(syncPkgs);
            } else if (mismatches.length > 0) {
              const summary = mismatches
                .map((m) => `${m.pkg} (${m.required} vs locked ${m.locked})`)
                .join(", ");
              throw new Error(
                `Composer lockfile mismatch blocked partial core update: ${summary}. Align those packages or retry with sync_lockfile enabled.`,
              );
            }
          }

          if (updateResult.code !== 0) {
            const combinedOut = `${updateResult.stdout}\n${updateResult.stderr}`;
            const netErr = parseUnreachableComposerRepo(combinedOut);
            if (netErr.isNetworkError && netErr.host) {
              throw new Error(
                `Unreachable Composer repository (${netErr.host}): DNS or host lookup failed (${updateResult.stderr || updateResult.stdout})`,
              );
            }
            throw new Error(
              `Composer core update (${corePkgName}) failed (exit ${updateResult.code}): ${updateResult.stderr || updateResult.stdout}`,
            );
          }
        } else {
          const verFlag = targetVersion
            ? ` --version=${shellQuote(targetVersion)}`
            : "";
          const updateCmd = wpCli.buildCommand(
            `core update${verFlag} --skip-plugins --skip-themes`,
          );
          updateResult = await executor.execute(updateCmd, {
            timeout: 5 * 60_000,
          });
          await tracker.trackCommand(
            "wp core update",
            updateCmd,
            updateResult,
            Date.now() - t0,
          );
          if (updateResult.code !== 0) {
            throw new Error(
              `wp core update failed (exit ${updateResult.code}): ${updateResult.stderr}`,
            );
          }
        }
        await job.updateProgress(70);
        // Step 2: Run DB schema upgrades
        const dbUpdateCmd = wpCli.buildCommand(
          "core update-db --skip-plugins --skip-themes",
        );
        const t1 = Date.now();
        const dbUpdateResult = await executor.execute(dbUpdateCmd, {
          timeout: 60_000,
        });
        await tracker.trackCommand(
          "wp core update-db",
          dbUpdateCmd,
          dbUpdateResult,
          Date.now() - t1,
        );
        if (dbUpdateResult.code !== 0) {
          throw new Error(
            `wp core update-db failed (exit ${dbUpdateResult.code}): ${dbUpdateResult.stderr}`,
          );
        }
        // Fetch the final version
        const versionResult = await executor.execute(
          wpCli.buildCommand("core version --skip-plugins --skip-themes"),
          { timeout: 15_000 },
        );
        if (versionResult.code !== 0) {
          throw new Error(
            `wp core version failed (exit ${versionResult.code}): ${versionResult.stderr}`,
          );
        }
        const newVersion = parseWpVersion(versionResult.stdout);
        if (composerDir && env.root_path) {
          await fixCyberPanelOwnership(executor, env.root_path, tracker, {
            preserveExecutable: true,
            preservePrivateFiles: true,
          }).catch(() => {});
        }
        if (env.url) {
          const postHealth = await this.checkHealth(env.url).catch(() => null);
          if (postHealth) {
            await tracker.track({
              step: "Post-update site health check",
              level: postHealth.healthy ? "info" : "error",
              detail: describeHealth(postHealth),
            });
            if (baselineHealth?.healthy && !postHealth.healthy) {
              throw new Error(
                `WP Core update broke the site (${postHealth.reason ?? describeHealth(postHealth)})`,
              );
            }
          }
        }
        const result = {
          updated: true,
          new_version: newVersion,
          update_output: updateResult.stdout,
          db_update_output: dbUpdateResult.stdout,
        };
        await tracker.track({
          step: "WP Core update complete",
          level: "info",
          detail: `version=${newVersion}`,
        });
        await job.updateProgress(100);
        await tracker.complete({
          executionLog: {
            ...result,
            steps: tracker.getEntries(),
          } as object,
        });
        return result;
      } catch (innerErr: unknown) {
        await restoreSnapshot();
        throw innerErr;
      } finally {
        if (snapDir) {
          await executor
            .execute(`rm -rf ${shellQuote(snapDir)}`, { timeout: 10_000 })
            .catch(() => {});
        }
      }
    } catch (err: unknown) {
      await tracker.fail(err, "wp:core-update");
      throw err;
    }
  }

  private async resolveComposerInvocation(
    executor: Awaited<
      ReturnType<
        typeof import("@bedrock-forge/remote-executor").createRemoteExecutor
      >
    >,
    composerDir: string,
    fallbackLsphpBin: string | null,
  ): Promise<string> {
    const lsphpBin = await resolveSitePhpBinary(executor, composerDir, [
      "json",
      "curl",
      "zip",
    ]).catch(() => fallbackLsphpBin);
    if (!lsphpBin) return "composer";
    const probe = await executor
      .execute(
        `c=$(command -v composer 2>/dev/null || true); if [ -n "$c" ] && head -c 256 "$c" 2>/dev/null | grep -qE '^#!.*php|<\\?php|PK'; then echo "PHAR:$c"; fi`,
        { timeout: 5_000 },
      )
      .catch(() => null);
    const line = probe?.stdout.trim() ?? "";
    if (line.startsWith("PHAR:")) {
      const bin = line.slice(5).trim();
      if (bin && /^\/[a-zA-Z0-9_.\/-]+$/.test(bin)) {
        return `${shellQuote(lsphpBin)} ${shellQuote(bin)}`;
      }
    }
    return "composer";
  }

  private async processMaintenanceMode(job: Job): Promise<unknown> {
    const {
      environmentId,
      jobExecutionId,
      enabled,
      revertAfterMinutes,
      message,
    } = job.data as WpMaintenanceModePayload;
    const tracker = await StepTracker.start(
      this.prisma,
      jobExecutionId,
      this.logger,
      job,
    );
    try {
      await tracker.track({
        step: `WP Maintenance: ${enabled ? "enable" : "disable"}`,
        level: "info",
        detail: `env=${environmentId}`,
      });
      const { executor, env } = await this.connectToEnv(environmentId, tracker);
      await job.updateProgress(20);
      const wpPath = await this.resolveWpPath(executor, env.root_path ?? "");
      const wpCli = await WpCliBuilder.create(executor, wpPath);
      const action = enabled ? "activate" : "deactivate";
      const wpCmd = wpCli.buildCommand(
        `maintenance-mode ${action} --skip-plugins`,
      );
      const t0 = Date.now();
      const wpResult = await executor.execute(wpCmd, { timeout: 30_000 });
      await tracker.trackCommand(
        `wp maintenance-mode ${action}`,
        wpCmd,
        wpResult,
        Date.now() - t0,
      );

      let source = "wp-cli";
      if (wpResult.code !== 0) {
        source = "file";
        const maintenancePath = `${wpPath}/.maintenance`;
        const fallbackCmd = enabled
          ? `printf '%s\\n' ${shellQuote(
              `<?php $upgrading = time();`,
            )} > ${shellQuote(maintenancePath)}`
          : `rm -f ${shellQuote(maintenancePath)}`;
        const fallback = await executor.execute(fallbackCmd, {
          timeout: 20_000,
        });
        await tracker.trackCommand(
          `maintenance fallback ${enabled ? "enable" : "disable"}`,
          fallbackCmd,
          fallback,
          0,
        );
        if (fallback.code !== 0) {
          throw new Error(
            `maintenance fallback failed (exit ${fallback.code}): ${fallback.stderr}`,
          );
        }
      }

      if (enabled && revertAfterMinutes && revertAfterMinutes > 0) {
        const { Queue } = await import("bullmq");
        const redisUrl = this.config.get<string>("redis.url")!;
        const wpActionsQueue = new Queue(QUEUES.WP_ACTIONS, {
          connection: { url: redisUrl },
        });
        const revertExec = await this.prisma.jobExecution.create({
          data: {
            queue_name: QUEUES.WP_ACTIONS,
            job_type: JOB_TYPES.WP_MAINTENANCE_MODE,
            bull_job_id: randomUUID(),
            environment_id: BigInt(environmentId),
            status: "queued",
            payload: {
              environmentId,
              enabled: false,
              scheduledAt: new Date().toISOString(),
            } as object,
          },
        });
        await wpActionsQueue.add(
          JOB_TYPES.WP_MAINTENANCE_MODE,
          {
            environmentId,
            jobExecutionId: Number(revertExec.id),
            enabled: false,
          },
          { ...DEFAULT_JOB_OPTIONS, delay: revertAfterMinutes * 60 * 1000 },
        );
        await wpActionsQueue.close();
        await tracker.track({
          step: `Maintenance auto-disable scheduled in ${revertAfterMinutes}m`,
          level: "info",
        });
      }

      const result = { success: true, enabled, source };
      await job.updateProgress(100);
      await tracker.complete({ executionLog: result });
      return result;
    } catch (err: unknown) {
      await tracker.fail(err, "wp:maintenance-mode");
      throw err;
    }
  }

  protected checkHealth(url: string): Promise<SiteHealthResult> {
    return checkSiteHealth(url);
  }

  private async resolveWpPath(
    executor: Awaited<
      ReturnType<
        typeof import("@bedrock-forge/remote-executor").createRemoteExecutor
      >
    >,
    rootPath: string,
  ): Promise<string> {
    return resolveWpCorePath(executor, rootPath);
  }

  private async connectToEnv(environmentId: number, tracker: StepTracker) {
    const env = await this.prisma.environment.findUniqueOrThrow({
      where: { id: BigInt(environmentId) },
      include: { server: true },
    });
    await tracker.track({
      step: "Connecting to server",
      level: "info",
      detail: env.server.ip_address,
    });
    const executor = createRemoteExecutor(
      await this.sshKey.getSshConfig(env.server),
    );
    return { executor, env };
  }
}

function safeJsonParse(str: string): unknown {
  try {
    return JSON.parse(str.trim());
  } catch {
    return null;
  }
}

export function sanitizeMaintenanceMessage(msg: string): string {
  return msg
    .replace(/<\?(php|=)?/gi, "")
    .replace(/\?>/g, "")
    .replace(/<\/?script>/gi, "")
    .replace(/\/\*/g, "")
    .replace(/\*\//g, "")
    .replace(/<[^>]*>/g, ""); // Strip HTML tags
}
