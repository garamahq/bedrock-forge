import { Processor, WorkerHost, InjectQueue } from "@nestjs/bullmq";
import { Logger, Optional } from "@nestjs/common";
import { DelayedError, Job, Queue } from "bullmq";
import { randomBytes, randomUUID } from "node:crypto";
import { PrismaService } from "../../prisma/prisma.service";
import { SshKeyService } from "../../services/ssh-key.service";
import { EncryptionService } from "../../encryption/encryption.service";
import { createRemoteExecutor } from "@bedrock-forge/remote-executor";
import {
  QUEUES,
  JOB_TYPES,
  CreateBedrockPayloadSchema,
  ProjectArchivePayloadSchema,
  ProjectRestorePayloadSchema,
  EnvironmentDecommissionPayloadSchema,
  GitDeployPayloadSchema,
  BACKUP_JOB_OPTIONS,
  isValidDbHost,
} from "@bedrock-forge/shared";
import { callCpApi, CpCreds, escapeMysql } from "../../utils/cyberpanel-http";
import { StepTracker } from "../../services/step-tracker";
import {
  shellQuote,
  fixCyberPanelOwnership,
  createRemoteMyCnf,
  cleanupRemoteMyCnf,
  buildMysqlCliCommand,
  MYSQLDUMP_COMPAT_FLAGS,
  WpCliBuilder,
  detectSiteOwnerAndGroup,
  resolveSitePhpBinary,
  resolveWpCorePath,
} from "../../utils/processor-utils";
import {
  detectContentDirectory,
  replaceLiteralUrlInFiles,
  runSerializedDbSearchReplace,
} from "../../utils/url-replace.utils";
import { streamDatabaseDumpBetweenServers } from "../../utils/stream-transfer.utils";
import { acquireEnvLockOrDefer, type EnvLockHandle } from "../../utils/env-lock";

// concurrency=1: Bedrock provisioning runs composer, git clone, SSH commands.
@Processor(QUEUES.PROJECTS, { concurrency: 1 })
export class CreateBedrockProcessor extends WorkerHost {
  private readonly logger = new Logger(CreateBedrockProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sshKey: SshKeyService,
    private readonly encryption: EncryptionService,
    @InjectQueue(QUEUES.BACKUPS) private readonly backupsQueue: Queue,
    @Optional()
    @InjectQueue(QUEUES.PROJECTS)
    private readonly projectsQueue?: Queue,
  ) {
    super();
  }

  async process(job: Job) {
    if (job.name === JOB_TYPES.PROJECT_CREATE_BEDROCK) {
      return this.handleCreateBedrock(job);
    }
    if (job.name === JOB_TYPES.PROJECT_ARCHIVE) {
      return this.handleProjectArchive(job);
    }
    if (job.name === JOB_TYPES.PROJECT_RESTORE) {
      return this.handleProjectRestore(job);
    }
    if (job.name === JOB_TYPES.ENVIRONMENT_DECOMMISSION) {
      return this.handleEnvironmentDecommission(job);
    }
    if (job.name === JOB_TYPES.PROJECT_GIT_DEPLOY) {
      return this.handleGitDeploy(job);
    }
  }

  private async handleCreateBedrock(job: Job) {
    const data = CreateBedrockPayloadSchema.parse(job.data);
    const { environmentId, jobExecutionId, cyberpanel, sourceEnvironmentId } =
      data;

    await this.prisma.jobExecution.update({
      where: { id: BigInt(jobExecutionId) },
      data: { status: "active", started_at: new Date() },
    });

    let websiteCreated = false;
    let cpCreds: CpCreds | null = null;
    let domain: string | null = null;

    try {
      const env = await this.prisma.environment.findUniqueOrThrow({
        where: { id: BigInt(environmentId) },
        include: { server: true },
      });
      const server = env.server;

      const executor = createRemoteExecutor(
        await this.sshKey.getSshConfig(server),
      );
      await job.updateProgress({ value: 5, step: "Connected to server" });

      // ── 1. CyberPanel provisioning ───────────────────────────────────
      const requestedDbHost = cyberpanel?.dbHost?.trim() || "localhost";
      if (!isValidDbHost(requestedDbHost)) {
        throw new Error(
          `Invalid database host "${requestedDbHost}": must be a valid hostname, IP, host:port, or socket path`,
        );
      }

      let resolvedCyberpanelDbPassword = cyberpanel?.dbPassword;
      if (cyberpanel && !resolvedCyberpanelDbPassword) {
        const storedCreds = await this.prisma.wpDbCredentials.findUnique({
          where: { environment_id: BigInt(environmentId) },
        });
        if (!storedCreds) {
          throw new Error(
            `Environment ${environmentId} has no stored DB credentials for provisioning`,
          );
        }
        resolvedCyberpanelDbPassword = this.encryption.decrypt(
          storedCreds.db_password_encrypted,
        );
      }

      const isLocalDbHost =
        requestedDbHost === "localhost" ||
        requestedDbHost === "127.0.0.1" ||
        requestedDbHost === "::1" ||
        requestedDbHost.startsWith("/");

      if (cyberpanel) {
        domain = cyberpanel.domain;

        if (server.cyberpanel_login) {
          const raw = this.encryption.decrypt(
            server.cyberpanel_login as string,
          );
          cpCreds = JSON.parse(raw) as CpCreds;
        } else {
          throw new Error("Server has no CyberPanel credentials configured");
        }

        this.logger.log(`Creating CyberPanel website for ${domain}`);

        // Verify CyberPanel API is accessible before starting
        try {
          await callCpApi(cpCreds, "/api/verifyLogin", {});
        } catch (verifyErr) {
          throw new Error(
            `CyberPanel API is not accessible: ${verifyErr instanceof Error ? verifyErr.message : String(verifyErr)}. ` +
              "Ensure API access is enabled in CyberPanel Admin → Security → API Access.",
          );
        }

        await callCpApi(cpCreds, "/api/createWebsite", {
          domainName: domain,
          phpSelection: cyberpanel.phpVersion ?? "8.3",
          email: cyberpanel.adminEmail ?? "admin@example.com",
          websiteOwner: cpCreds.username,
          package: "Default",
          websiteOwnerEmail: cyberpanel.adminEmail ?? "admin@example.com",
          ssl: 0,
          dkim: 0,
          openbasedir: 0,
        });
        websiteCreated = true;
        await job.updateProgress({
          value: 20,
          step: "CyberPanel website created",
        });

        this.logger.log(
          `Creating/verifying database: ${cyberpanel.dbName} on host ${requestedDbHost}`,
        );
        if (!isLocalDbHost) {
          const checkCnf = await createRemoteMyCnf(
            executor,
            {
              dbUser: cyberpanel.dbUser,
              dbPassword: resolvedCyberpanelDbPassword ?? "",
              dbHost: requestedDbHost,
            },
            job.id ?? "default",
            "cb_chk",
            { includeDatabase: false },
          );
          try {
            const safeDbName = cyberpanel.dbName;
            if (!/^[a-zA-Z0-9_-]{1,64}$/.test(safeDbName)) {
              throw new Error(
                `Database name '${safeDbName}' contains characters that are not safe for MySQL.`,
              );
            }
            const extCheck = await executor.execute(
              buildMysqlCliCommand(
                "mysql",
                checkCnf,
                `-e ${shellQuote(`CREATE DATABASE IF NOT EXISTS \`${safeDbName}\`; SELECT 1;`)}`,
              ),
            );
            if (extCheck.code !== 0) {
              throw new Error(
                `External database host "${requestedDbHost}" verification failed (exit ${extCheck.code}): ${extCheck.stderr || extCheck.stdout}`,
              );
            }
          } finally {
            await cleanupRemoteMyCnf(executor, checkCnf);
          }
        } else {
          try {
            await callCpApi(cpCreds, "/api/submitDBCreation", {
              databaseWebsite: domain,
              dbName: cyberpanel.dbName,
              dbUsername: cyberpanel.dbUser,
              dbPassword: resolvedCyberpanelDbPassword ?? "",
            });
          } catch (dbApiErr) {
            this.logger.warn(
              `CyberPanel submitDBCreation failed (${dbApiErr instanceof Error ? dbApiErr.message : String(dbApiErr)}), falling back to MySQL CLI`,
            );

            // Validate identifiers before embedding in backtick-quoted SQL.
            // MySQL identifiers are restricted to alphanumeric, underscore, hyphen.
            // This prevents backtick injection: escapeMysql() does not escape backticks.
            const safeIdentifier = /^[a-zA-Z0-9_-]{1,64}$/;
            if (!safeIdentifier.test(cyberpanel.dbName)) {
              throw new Error(
                `Database name '${cyberpanel.dbName}' contains characters that are not safe for MySQL CLI. ` +
                  `Allowed: letters, numbers, underscores, hyphens.`,
              );
            }
            if (!safeIdentifier.test(cyberpanel.dbUser)) {
              throw new Error(
                `Database user '${cyberpanel.dbUser}' contains characters that are not safe for MySQL CLI.`,
              );
            }

            const dbName = cyberpanel.dbName; // validated above — safe for backtick quoting
            const dbUser = cyberpanel.dbUser; // validated above
            const dbPassword = escapeMysql(resolvedCyberpanelDbPassword ?? "");
            const grantHost =
              requestedDbHost === "127.0.0.1" || requestedDbHost === "::1"
                ? requestedDbHost
                : "localhost";
            const sqlQuery = `CREATE DATABASE IF NOT EXISTS \`${dbName}\`; ` +
              `CREATE USER IF NOT EXISTS '${dbUser}'@'${grantHost}' IDENTIFIED BY '${dbPassword}'; ` +
              `GRANT ALL PRIVILEGES ON \`${dbName}\`.* TO '${dbUser}'@'${grantHost}'; ` +
              `FLUSH PRIVILEGES;`;
            const mysqlResult = await executor.execute(
              `mysql -e ${shellQuote(sqlQuery)}`,
            );
            if (mysqlResult.code !== 0) {
              throw new Error(
                `Database creation failed via both CyberPanel API and MySQL CLI. ` +
                  `API error: ${dbApiErr instanceof Error ? dbApiErr.message : String(dbApiErr)}. ` +
                  `MySQL error: ${mysqlResult.stderr}`,
              );
            }
            this.logger.log(
              `Database ${cyberpanel.dbName} created via MySQL CLI`,
            );
          }
        }
        await job.updateProgress({ value: 30, step: "Database created" });
      }

      // ── 2a. Clone mode ───────────────────────────────────────────────

      if (sourceEnvironmentId) {
        const srcEnv = await this.prisma.environment.findUniqueOrThrow({
          where: { id: BigInt(sourceEnvironmentId) },
          include: {
            server: true,
            wp_db_credentials: true,
          },
        });

        if (!srcEnv.wp_db_credentials) {
          throw new Error("Source environment has no DB credentials stored");
        }

        const sc = srcEnv.wp_db_credentials;
        const srcCreds = {
          dbName: this.encryption.decrypt(sc.db_name_encrypted),
          dbUser: this.encryption.decrypt(sc.db_user_encrypted),
          dbPassword: this.encryption.decrypt(sc.db_password_encrypted),
          dbHost: this.encryption.decrypt(sc.db_host_encrypted),
        };

        const srcExecutor = createRemoteExecutor(
          await this.sshKey.getSshConfig(srcEnv.server),
        );

        await job.updateProgress({
          value: 35,
          step: "Connected to source server",
        });

        // ── Dump source DB ──
        const dumpTmp = `/tmp/cb_clone_${job.id}.sql`;
        const srcMycnf = await createRemoteMyCnf(
          srcExecutor,
          srcCreds,
          job.id ?? "default",
          "cb_src",
          { includeDatabase: false },
        );
        try {
          const dumpResult = await srcExecutor.execute(
            buildMysqlCliCommand(
              "mysqldump",
              srcMycnf,
              `--single-transaction --quick ${MYSQLDUMP_COMPAT_FLAGS} ${shellQuote(srcCreds.dbName)} > ${shellQuote(dumpTmp)}`,
            ),
          );
          if (dumpResult.code !== 0) {
            throw new Error(
              `mysqldump failed (exit ${dumpResult.code}): ${dumpResult.stderr}`,
            );
          }
        } finally {
          await cleanupRemoteMyCnf(srcExecutor, srcMycnf);
        }
        await job.updateProgress({ value: 50, step: "Source database dumped" });

        // ── Transfer + import ──
        await streamDatabaseDumpBetweenServers({
          sourceExecutor: srcExecutor,
          targetExecutor: executor,
          sourceRemotePath: dumpTmp,
          targetRemotePath: dumpTmp,
          sourceLabel: srcEnv.server.ip_address,
          targetLabel: server.ip_address,
          localDirectoryPrefix: `bf-cb-clone-${job.id ?? "default"}-`,
          onProgress: async (offset, step) => {
            await job.updateProgress({ value: 50 + offset, step });
          },
        });

        const dbName = cyberpanel?.dbName ?? srcCreds.dbName;
        const dbUser = cyberpanel?.dbUser ?? srcCreds.dbUser;
        const dbPassword = resolvedCyberpanelDbPassword ?? srcCreds.dbPassword;
        const dbHost = requestedDbHost;

        let tgtMycnf: string | null = null;
        try {
          tgtMycnf = await createRemoteMyCnf(
            executor,
            { dbUser, dbPassword, dbHost },
            job.id ?? "default",
            "cb_tgt",
          );
          const importResult = await executor.execute(
            buildMysqlCliCommand(
              "mysql",
              tgtMycnf,
              `${shellQuote(dbName)} < ${shellQuote(dumpTmp)}`,
            ),
          );
          if (importResult.code !== 0) {
            throw new Error(
              `mysql import failed (exit ${importResult.code}): ${importResult.stderr}`,
            );
          }
        } finally {
          if (tgtMycnf) {
            await cleanupRemoteMyCnf(executor, tgtMycnf);
          }
          await executor.execute(`rm -f ${shellQuote(dumpTmp)}`).catch(() => {});
        }
        await job.updateProgress({ value: 60, step: "Database imported" });

        // ── rsync files ──
        const srcPath = srcEnv.root_path?.replace(/\/+$/, "") ?? "";
        const tgtPath = env.root_path?.replace(/\/+$/, "") ?? "";
        if (!srcPath || !tgtPath) {
          throw new Error(
            `Source or target environment root_path is missing (src="${srcPath}", tgt="${tgtPath}"); cannot copy files after DB import`,
          );
        }

        await executor.execute(
          `chattr -R -i -a ${shellQuote(tgtPath)} 2>/dev/null || true; chmod -R u+w ${shellQuote(tgtPath)} 2>/dev/null || true; mkdir -p ${shellQuote(tgtPath)}`,
        );

        if (srcEnv.server.id === server.id) {
          // Same server — local rsync
          const rsyncResult = await executor.execute(
            `rsync -a --delete ${shellQuote(srcPath + "/")} ${shellQuote(tgtPath + "/")}`,
          );
          if (rsyncResult.code !== 0) {
            throw new Error(
              `Same-server rsync failed during file copy after DB import (exit ${rsyncResult.code}): ${rsyncResult.stderr || rsyncResult.stdout}`,
            );
          }
        } else {
          // Cross-server via tar pipe
          const srcKey = await this.sshKey.resolvePrivateKey(srcEnv.server);
          const srcPort = Number(srcEnv.server.ssh_port ?? 22);
          const keyTmp = `/tmp/cb_key_${job.id}`;
          const knownHostsTmp = `/tmp/cb_known_hosts_${job.id}`;
          try {
            await executor.pushFile({ remotePath: keyTmp, content: srcKey });
            await executor.execute(`chmod 600 ${shellQuote(keyTmp)}`);
            const peerTrust = await this.sshKey.preparePeerKnownHosts(
              executor,
              {
                name: srcEnv.server.name,
                ip_address: srcEnv.server.ip_address,
                ssh_port: srcEnv.server.ssh_port,
                host_key_fingerprint: srcEnv.server.host_key_fingerprint ?? null,
              },
              knownHostsTmp,
            );
            const pullResult = await executor.execute(
              `ssh ${peerTrust.sshOptions} -p ${srcPort} -i ${shellQuote(keyTmp)} ${shellQuote(srcEnv.server.ssh_user)}@${shellQuote(srcEnv.server.ip_address)} "tar -cz -C ${shellQuote(srcPath)} ." | tar -xz -C ${shellQuote(tgtPath)} --no-same-owner --no-same-permissions --touch --unlink-first --warning=no-timestamp`,
            );
            if (pullResult.code !== 0) {
              throw new Error(
                `Failed to transfer files from source server (copy stage after DB import, exit ${pullResult.code}): ${pullResult.stderr}`,
              );
            }
          } finally {
            try {
              const rmRes = await executor.execute(
                `rm -f ${shellQuote(keyTmp)} ${shellQuote(knownHostsTmp)}`,
              );
              if (rmRes.code !== 0) {
                this.logger.warn(
                  `Cleanup of temp clone SSH artifacts exited ${rmRes.code}: ${rmRes.stderr}`,
                );
              }
            } catch (cleanupErr) {
              this.logger.warn(
                `Failed to clean up temp clone SSH artifacts: ${cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr)}`,
              );
            }
          }
        }
        await job.updateProgress({ value: 70, step: "Files synced" });

        // Remove copied source .env files and write target DB identity/.env
        // strictly BEFORE running any search-replace or WP-CLI commands (#113).
        const rmEnvRes = await executor.execute(
          `rm -f ${shellQuote(tgtPath + "/.env")} ${shellQuote(tgtPath + "/.env.local")} ${shellQuote(tgtPath + "/.env.production.local")} ${shellQuote(tgtPath + "/.env.staging.local")}`,
        );
        if (rmEnvRes.code !== 0) {
          throw new Error(
            `Failed to clear copied source .env before writing target configuration (exit ${rmEnvRes.code}): ${rmEnvRes.stderr}`,
          );
        }

        await this.storeDbCredentials(
          environmentId,
          dbName,
          dbUser,
          dbPassword,
          dbHost,
        );

        await this.writeEnvFile(
          executor,
          tgtPath,
          dbName,
          dbUser,
          dbPassword,
          dbHost,
          env.type ?? "production",
          env.url ?? "",
        );
        await executor.execute(
          `chmod 600 ${shellQuote(tgtPath + "/.env")} 2>/dev/null || true`,
        );

        // ── URL search-replace (serialization-aware PHP script #111) ───────────
        const srcUrl = srcEnv.url ?? null;
        const tgtUrl = env.url ?? null;

        if (srcUrl && tgtUrl && srcUrl !== tgtUrl) {
          await runSerializedDbSearchReplace({
            executor,
            creds: { dbUser, dbPassword, dbHost },
            dbName,
            sourceUrl: srcUrl,
            targetUrl: tgtUrl,
            jobId: job.id ?? "default",
            tmpTag: "clone",
            onLog: (entry) => {
              if (entry.level === "error") {
                this.logger.error(`${entry.step}: ${entry.detail ?? ""}`);
              } else {
                this.logger.log(`${entry.step}: ${entry.detail ?? ""}`);
              }
            },
          });
        }
        await job.updateProgress({
          value: 80,
          step: "URL search-replace done",
        });

        // Replace hardcoded literal URLs in detected content directory (#112)
        if (srcUrl && tgtUrl && srcUrl !== tgtUrl) {
          const contentPath = await detectContentDirectory(executor, tgtPath);
          await replaceLiteralUrlInFiles(
            executor,
            contentPath,
            srcUrl,
            tgtUrl,
            (entry) => {
              if (entry.level === "error") {
                this.logger.error(`${entry.step}: ${entry.detail ?? ""}`);
              } else if (entry.level === "warn") {
                this.logger.warn(`${entry.step}: ${entry.detail ?? ""}`);
              }
            },
          );
        }

        // Flush WordPress caches (isolated from third-party plugins/themes)
        // Run as the site owner so their PHP-FPM environment (with mysqli) is used.
        {
          const wpCorePath = await resolveWpCorePath(executor, tgtPath);
          const wpCli = await WpCliBuilder.create(executor, wpCorePath);
          await executor
            .execute(
              wpCli.buildCommand("cache flush --skip-themes --skip-plugins"),
            )
            .catch(() => {});
          await executor
            .execute(
              wpCli.buildCommand("rewrite flush --skip-themes --skip-plugins"),
            )
            .catch(() => {});
        }
        await executor
          .execute(
            `rm -rf ${shellQuote(tgtPath)}/wp-content/cache ${shellQuote(tgtPath)}/wp-content/et-cache 2>/dev/null; true`,
          )
          .catch(() => {});
      } else {
        // ── 2b. Fresh Bedrock install ────────────────────────────────

        const dbName = cyberpanel?.dbName ?? "wordpress";
        const dbUser = cyberpanel?.dbUser ?? "wordpress";
        const dbPassword = resolvedCyberpanelDbPassword ?? "";
        const dbHost = cyberpanel?.dbHost ?? "localhost";

        // Install Composer if missing
        const composerCheck = await executor.execute(
          "command -v composer && echo ok || echo missing",
        );
        if (composerCheck.stdout.trim().includes("missing")) {
          await executor.execute(
            "php -r \"copy('https://getcomposer.org/installer', '/tmp/composer-setup.php');\" && php /tmp/composer-setup.php --install-dir=/usr/local/bin --filename=composer && rm /tmp/composer-setup.php",
          );
        }
        await job.updateProgress({ value: 40, step: "Composer ready" });

        // Create Bedrock project
        const rootPath =
          env.root_path ?? `/home/${domain ?? "site"}/public_html`;
        const composerPhpBin = await resolveSitePhpBinary(
          executor,
          rootPath,
          ["json", "curl", "zip"],
        ).catch(() => null);
        const composerCmd = composerPhpBin
          ? `${shellQuote(composerPhpBin)} "$(command -v composer)"`
          : "composer";
        await executor.execute(
          `chattr -R -i -a ${shellQuote(rootPath)} 2>/dev/null || true; chmod -R u+w ${shellQuote(rootPath)} 2>/dev/null || true; rm -rf ${shellQuote(rootPath)} && ${composerCmd} create-project roots/bedrock ${shellQuote(rootPath)} --no-interaction`,
        );
        await job.updateProgress({ value: 70, step: "Bedrock installed" });

        await this.writeEnvFile(
          executor,
          rootPath,
          dbName,
          dbUser,
          dbPassword,
          dbHost,
          env.type ?? "production",
          env.url ?? "",
        );
        await this.storeDbCredentials(
          environmentId,
          dbName,
          dbUser,
          dbPassword,
          dbHost,
        );
      }

      // Configure Bedrock OpenLiteSpeed vhost docRoot & htaccess redirect & .env permissions
      const siteRoot =
        env.root_path ?? `/home/${domain ?? "site"}/public_html`;
      await this.configureBedrockWebRootAndHtaccess(executor, domain, siteRoot);

      // Fix ownership: public_html itself → user:nogroup (750), contents → user:user
      await fixCyberPanelOwnership(executor, env.root_path);

      await job.updateProgress({ value: 95, step: "Finalizing" });

      await this.prisma.jobExecution.update({
        where: { id: BigInt(jobExecutionId) },
        data: { status: "completed", completed_at: new Date() },
      });

      await job.updateProgress({ value: 100, step: "Done" });
      this.logger.log(
        `Bedrock setup complete for environment #${environmentId}`,
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`CreateBedrock job failed: ${msg}`);

      // Rollback CyberPanel website if we created it
      if (websiteCreated && cpCreds && domain) {
        try {
          await callCpApi(cpCreds, "/api/deleteWebsite", {
            domainName: domain,
          });
          this.logger.warn(`Rolled back CyberPanel website: ${domain}`);
        } catch (rollbackErr) {
          this.logger.error(`CyberPanel rollback failed: ${rollbackErr}`);
        }
      }

      // Detach job execution from the environment before deleting it
      await this.prisma.jobExecution.update({
        where: { id: BigInt(jobExecutionId) },
        data: {
          status: "failed",
          last_error: msg,
          completed_at: new Date(),
          environment_id: null,
        },
      });

      // Clean up local DB records so orphaned projects don't linger
      try {
        const envRecord = await this.prisma.environment.findUnique({
          where: { id: BigInt(environmentId) },
          select: { project_id: true },
        });
        if (envRecord) {
          await this.prisma.environment.delete({
            where: { id: BigInt(environmentId) },
          });
          // Delete project only if it has no other environments
          const remaining = await this.prisma.environment.count({
            where: { project_id: envRecord.project_id },
          });
          if (remaining === 0) {
            await this.prisma.project.delete({
              where: { id: envRecord.project_id },
            });
          }
          this.logger.warn(
            `Cleaned up local records for failed environment #${environmentId}`,
          );
        }
      } catch (cleanupErr) {
        this.logger.error(`Local DB cleanup failed: ${cleanupErr}`);
      }

      throw err;
    }
  }

  private async writeEnvFile(
    executor: ReturnType<typeof createRemoteExecutor>,
    rootPath: string,
    dbName: string,
    dbUser: string,
    dbPassword: string,
    dbHost: string,
    wpEnv: string,
    wpHome: string,
  ) {
    // 64-character cryptographically secure random salt per WordPress specification
    const salt = () => randomBytes(48).toString("base64url").slice(0, 64);

    const escapeSingleQuote = (val: string) => val.replace(/'/g, "\\'");
    const envContent = [
      `DB_NAME='${escapeSingleQuote(dbName)}'`,
      `DB_USER='${escapeSingleQuote(dbUser)}'`,
      `DB_PASSWORD='${escapeSingleQuote(dbPassword)}'`,
      `DB_HOST='${escapeSingleQuote(dbHost)}'`,
      ``,
      `WP_ENV='${escapeSingleQuote(wpEnv)}'`,
      `WP_HOME='${escapeSingleQuote(wpHome)}'`,
      `WP_SITEURL=\${WP_HOME}/wp`,
      ``,
      `AUTH_KEY='${salt()}'`,
      `SECURE_AUTH_KEY='${salt()}'`,
      `LOGGED_IN_KEY='${salt()}'`,
      `NONCE_KEY='${salt()}'`,
      `AUTH_SALT='${salt()}'`,
      `SECURE_AUTH_SALT='${salt()}'`,
      `LOGGED_IN_SALT='${salt()}'`,
      `NONCE_SALT='${salt()}'`,
    ].join("\n");

    await executor.pushFile({
      remotePath: `${rootPath}/.env`,
      content: Buffer.from(envContent),
    });
  }

  private async storeDbCredentials(
    environmentId: number,
    dbName: string,
    dbUser: string,
    dbPassword: string,
    dbHost: string,
  ) {
    const data = {
      environment_id: BigInt(environmentId),
      db_name_encrypted: this.encryption.encrypt(dbName),
      db_user_encrypted: this.encryption.encrypt(dbUser),
      db_password_encrypted: this.encryption.encrypt(dbPassword),
      db_host_encrypted: this.encryption.encrypt(dbHost),
    };

    await this.prisma.wpDbCredentials.upsert({
      where: { environment_id: BigInt(environmentId) },
      create: data,
      update: {
        db_name_encrypted: data.db_name_encrypted,
        db_user_encrypted: data.db_user_encrypted,
        db_password_encrypted: data.db_password_encrypted,
        db_host_encrypted: data.db_host_encrypted,
      },
    });
  }

  private getDomainFromUrl(urlStr: string): string {
    try {
      const url = new URL(urlStr);
      return url.hostname;
    } catch {
      return urlStr
        .replace(/^https?:\/\//i, "")
        .replace(/:\d+/, "")
        .split("/")[0];
    }
  }

  private async handleProjectArchive(job: Job) {
    const data = ProjectArchivePayloadSchema.parse(job.data);
    const { projectId, jobExecutionId, createBackup, deleteFromCyberpanel, deleteProject } = data;

    await this.prisma.jobExecution.update({
      where: { id: BigInt(jobExecutionId) },
      data: { status: "active", started_at: new Date() },
    });

    try {
      const project = await this.prisma.project.findUniqueOrThrow({
        where: { id: BigInt(projectId) },
        include: {
          environments: {
            include: {
              server: true,
              wp_db_credentials: true,
            },
          },
        },
      });

      const envs = project.environments ?? [];
      const totalSteps = envs.length * ( (createBackup ? 1 : 0) + (deleteFromCyberpanel ? 1 : 0) );
      let currentStep = 0;

      for (const env of envs) {
        // Step 1: Create Backup
        if (createBackup) {
          await job.updateProgress({
            value: Math.round((currentStep / totalSteps) * 100),
            step: `Backing up environment: ${env.type}`,
          });

          if (!env.google_drive_folder_id) {
            throw new Error(`Environment ${env.id} (${env.type}) has no Google Drive folder ID configured`);
          }

          const bullJobId = randomUUID();
          const { backupExec, backup } = await this.prisma.$transaction(
            async (tx) => {
              const createdExec = await tx.jobExecution.create({
                data: {
                  queue_name: QUEUES.BACKUPS,
                  job_type: JOB_TYPES.BACKUP_CREATE,
                  bull_job_id: bullJobId,
                  environment_id: env.id,
                  status: "queued",
                  payload: { environmentId: Number(env.id), type: "full" },
                },
              });
              const createdBackup = await tx.backup.create({
                data: {
                  environment_id: env.id,
                  job_execution_id: createdExec.id,
                  type: "full",
                  status: "pending",
                },
              });
              return { backupExec: createdExec, backup: createdBackup };
            },
          );

          try {
            await this.backupsQueue.add(
              JOB_TYPES.BACKUP_CREATE,
              {
                environmentId: Number(env.id),
                type: "full",
                jobExecutionId: Number(backupExec.id),
                backupId: Number(backup.id),
              },
              { ...BACKUP_JOB_OPTIONS, jobId: bullJobId },
            );
          } catch (enqueueErr) {
            const errMsg =
              enqueueErr instanceof Error
                ? enqueueErr.message
                : String(enqueueErr);
            const now = new Date();
            await Promise.allSettled([
              this.prisma.jobExecution.update({
                where: { id: backupExec.id },
                data: { status: "failed", last_error: errMsg, completed_at: now },
              }),
              this.prisma.backup.update({
                where: { id: backup.id },
                data: {
                  status: "failed",
                  error_message: errMsg,
                  completed_at: now,
                },
              }),
            ]);
            throw enqueueErr;
          }

          // Poll for backup completion
          let isDone = false;
          const startTime = Date.now();
          while (!isDone && (Date.now() - startTime < 15 * 60 * 1000)) {
            const exec = await this.prisma.jobExecution.findUnique({
              where: { id: backupExec.id },
            });
            if (!exec) throw new Error("Backup execution trace deleted");
            if (exec.status === "completed") {
              isDone = true;
            } else if (exec.status === "failed") {
              throw new Error(`Backup failed: ${exec.last_error}`);
            } else {
              await new Promise((resolve) => setTimeout(resolve, 5000));
            }
          }
          if (!isDone) {
            throw new Error(`Backup timed out after 15 minutes`);
          }

          currentStep++;
        }

        // Step 2: Delete from CyberPanel
        if (deleteFromCyberpanel) {
          await job.updateProgress({
            value: Math.round((currentStep / totalSteps) * 100),
            step: `Deleting website from CyberPanel: ${env.type}`,
          });

          const server = env.server;
          if (server.cyberpanel_login) {
            const raw = this.encryption.decrypt(server.cyberpanel_login as string);
            const cpCreds = JSON.parse(raw) as CpCreds;
            const domain = this.getDomainFromUrl(env.url);

            this.logger.log(`Deleting CyberPanel website ${domain} for env ${env.id}`);
            try {
              await callCpApi(cpCreds, "/api/deleteWebsite", {
                domainName: domain,
              });
            } catch (apiErr) {
              this.logger.error(`CyberPanel deleteWebsite API call failed for domain ${domain}: ${apiErr instanceof Error ? apiErr.message : String(apiErr)}`);
            }
          } else {
            this.logger.warn(`Server ${server.id} has no CyberPanel credentials — website deletion skipped`);
          }

          // Clean up database & database user if credentials exist
          if (env.wp_db_credentials) {
            try {
              const dbName = this.encryption.decrypt(env.wp_db_credentials.db_name_encrypted);
              const dbUser = this.encryption.decrypt(env.wp_db_credentials.db_user_encrypted);

              const safeIdentifier = /^[a-zA-Z0-9_-]{1,64}$/;
              if (!safeIdentifier.test(dbName)) {
                throw new Error(`Database name '${dbName}' contains unsafe characters`);
              }
              if (!safeIdentifier.test(dbUser)) {
                throw new Error(`Database user '${dbUser}' contains unsafe characters`);
              }

              this.logger.log(`Dropping database ${dbName} and user ${dbUser} on server ${server.id}`);
              const sshConfig = await this.sshKey.getSshConfig(server);
              const executor = createRemoteExecutor(sshConfig);

              this.logger.log(`Attempting CyberPanel CLI database deletion for ${dbName}`);
              const cpCliResult = await executor.execute(`cyberpanel deleteDatabase --databaseName ${shellQuote(dbName)}`);
              if (cpCliResult.code === 0) {
                this.logger.log(`Successfully deleted database ${dbName} via CyberPanel CLI`);
              } else {
                this.logger.warn(`CyberPanel CLI database deletion failed (code ${cpCliResult.code}): ${cpCliResult.stderr || cpCliResult.stdout}. Falling back to manual MySQL cleanup.`);

                // 1. Drop the actual database
                await executor.execute(`mysql -e ${shellQuote(`DROP DATABASE IF EXISTS \`${dbName}\`;`)}`).catch((err) => {
                  this.logger.warn(`Failed to drop database \`${dbName}\`: ${err instanceof Error ? err.message : String(err)}`);
                });

                // 2. Drop the local MySQL user
                await executor.execute(`mysql -e ${shellQuote(`DROP USER IF EXISTS '${dbUser}'@'localhost';`)}`).catch((err) => {
                  this.logger.warn(`Failed to drop MySQL user '${dbUser}': ${err instanceof Error ? err.message : String(err)}`);
                });

                // 3. Delete metadata from CyberPanel's internal MySQL system database
                await executor.execute(`mysql -e ${shellQuote(`DELETE FROM cyberpanel.databases_databases WHERE dbname='${dbName}';`)}`).catch((err) => {
                  this.logger.warn(`Failed to delete record from cyberpanel.databases_databases for '${dbName}': ${err instanceof Error ? err.message : String(err)}`);
                });

                // 4. Flush privileges to ensure changes take effect
                await executor.execute(`mysql -e ${shellQuote("FLUSH PRIVILEGES;")}`).catch((err) => {
                  this.logger.warn(`Failed to flush MySQL privileges: ${err instanceof Error ? err.message : String(err)}`);
                });
              }

              this.logger.log(`Successfully completed cleanup for database ${dbName} and user ${dbUser} on server ${server.id}`);
            } catch (dbErr) {
              this.logger.error(`Database/user deletion failed for env ${env.id}: ${dbErr instanceof Error ? dbErr.message : String(dbErr)}`);
            }
          }

          currentStep++;
        }
      }

      await job.updateProgress({
        value: 100,
        step: "Archival completed successfully",
      });

      await this.prisma.jobExecution.update({
        where: { id: BigInt(jobExecutionId) },
        data: {
          status: "completed",
          completed_at: new Date(),
          progress: 100,
        },
      });

      if (deleteProject) {
        this.logger.log(`ProjectArchive job: Purging project ${projectId} from DB`);
        await this.prisma.project.delete({
          where: { id: BigInt(projectId) },
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`ProjectArchive job failed: ${msg}`);

      await this.prisma.jobExecution.update({
        where: { id: BigInt(jobExecutionId) },
        data: {
          status: "failed",
          last_error: msg,
          completed_at: new Date(),
        },
      });

      throw err;
    }
  }

  private async handleProjectRestore(job: Job) {
    const data = ProjectRestorePayloadSchema.parse(job.data);
    const { projectId, jobExecutionId, environmentBackups } = data;

    await this.prisma.jobExecution.update({
      where: { id: BigInt(jobExecutionId) },
      data: { status: "active", started_at: new Date() },
    });

    try {
      const project = await this.prisma.project.findUniqueOrThrow({
        where: { id: BigInt(projectId) },
        include: {
          environments: {
            include: {
              server: true,
              wp_db_credentials: true,
            },
          },
        },
      });

      const envs = project.environments ?? [];
      const totalSteps = envs.length * 3; // Recreate web, Recreate DB, Restore backup
      let currentStep = 0;

      for (const env of envs) {
        // Identify backup to restore
        let backupId = environmentBackups[String(env.id)];
        if (!backupId) {
          const latestBackup = await this.prisma.backup.findFirst({
            where: { environment_id: env.id, status: "completed" },
            orderBy: { created_at: "desc" },
          });
          if (!latestBackup) {
            throw new Error(`No completed backup found for environment ${env.id} (${env.type}) to restore`);
          }
          backupId = Number(latestBackup.id);
        }

        const server = env.server;
        const domain = this.getDomainFromUrl(env.url);

        // 1. Recreate website in CyberPanel
        await job.updateProgress({
          value: Math.round((currentStep / totalSteps) * 100),
          step: `Recreating CyberPanel website for environment: ${env.type}`,
        });

        if (server.cyberpanel_login) {
          const raw = this.encryption.decrypt(server.cyberpanel_login as string);
          const cpCreds = JSON.parse(raw) as CpCreds;

          await callCpApi(cpCreds, "/api/createWebsite", {
            domainName: domain,
            phpSelection: "8.3",
            email: "admin@example.com",
            websiteOwner: cpCreds.username,
            package: "Default",
            websiteOwnerEmail: "admin@example.com",
            ssl: 0,
            dkim: 0,
            openbasedir: 0,
          });

          currentStep++;

          // 2. Recreate Database in CyberPanel
          await job.updateProgress({
            value: Math.round((currentStep / totalSteps) * 100),
            step: `Recreating CyberPanel database for environment: ${env.type}`,
          });

          if (env.wp_db_credentials) {
            const dbName = this.encryption.decrypt(env.wp_db_credentials.db_name_encrypted);
            const dbUser = this.encryption.decrypt(env.wp_db_credentials.db_user_encrypted);
            const dbPassword = this.encryption.decrypt(env.wp_db_credentials.db_password_encrypted);

            await callCpApi(cpCreds, "/api/submitDBCreation", {
              databaseWebsite: domain,
              dbName,
              dbUsername: dbUser,
              dbPassword,
            });
          } else {
            this.logger.warn(`No database credentials configured for environment ${env.id} — database creation skipped`);
          }

          currentStep++;
        } else {
          this.logger.warn(`Server ${server.id} has no CyberPanel credentials — website/db creation skipped`);
          currentStep += 2;
        }

        // 3. Restore backup
        await job.updateProgress({
          value: Math.round((currentStep / totalSteps) * 100),
          step: `Restoring backup for environment: ${env.type}`,
        });

        const bullJobId = randomUUID();
        const restoreExec = await this.prisma.jobExecution.create({
          data: {
            queue_name: QUEUES.BACKUPS,
            job_type: JOB_TYPES.BACKUP_RESTORE,
            bull_job_id: bullJobId,
            environment_id: env.id,
            status: "queued",
            payload: { backupId, environmentId: Number(env.id) },
          },
        });

        await this.backupsQueue.add(
          JOB_TYPES.BACKUP_RESTORE,
          {
            backupId,
            environmentId: Number(env.id),
            jobExecutionId: Number(restoreExec.id),
          },
          { ...BACKUP_JOB_OPTIONS, jobId: bullJobId },
        );

        // Poll for restore completion
        let isDone = false;
        const startTime = Date.now();
        while (!isDone && (Date.now() - startTime < 15 * 60 * 1000)) {
          const exec = await this.prisma.jobExecution.findUnique({
            where: { id: restoreExec.id },
          });
          if (!exec) throw new Error("Restore execution trace deleted");
          if (exec.status === "completed") {
            isDone = true;
          } else if (exec.status === "failed") {
            throw new Error(`Backup restore failed: ${exec.last_error}`);
          } else {
            await new Promise((resolve) => setTimeout(resolve, 5000));
          }
        }
        if (!isDone) {
          throw new Error(`Backup restore timed out after 15 minutes`);
        }

        // Re-apply Bedrock OLS docRoot (/web) & .htaccess guards after CyberPanel website recreation
        if (env.root_path) {
          const restoreExecutor = createRemoteExecutor(
            await this.sshKey.getSshConfig(server),
          );
          await this.configureBedrockWebRootAndHtaccess(
            restoreExecutor,
            domain,
            env.root_path,
          );
          await fixCyberPanelOwnership(restoreExecutor, env.root_path);
        }

        currentStep++;
      }

      await job.updateProgress({
        value: 100,
        step: "Restoration completed successfully",
      });

      await this.prisma.jobExecution.update({
        where: { id: BigInt(jobExecutionId) },
        data: {
          status: "completed",
          completed_at: new Date(),
          progress: 100,
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`ProjectRestore job failed: ${msg}`);

      await this.prisma.jobExecution.update({
        where: { id: BigInt(jobExecutionId) },
        data: {
          status: "failed",
          last_error: msg,
          completed_at: new Date(),
        },
      });

      throw err;
    }
  }

  private async handleEnvironmentDecommission(job: Job) {
    const data = EnvironmentDecommissionPayloadSchema.parse(job.data);
    const { environmentId, jobExecutionId, deleteFromCyberpanel } = data;

    await this.prisma.jobExecution.update({
      where: { id: BigInt(jobExecutionId) },
      data: { status: "active", started_at: new Date() },
    });

    try {
      const env = await this.prisma.environment.findUnique({
        where: { id: BigInt(environmentId) },
        include: {
          server: true,
          wp_db_credentials: true,
        },
      });

      if (!env) {
        this.logger.warn(`Environment ${environmentId} already deleted or not found`);
      } else {
        if (deleteFromCyberpanel) {
          const server = env.server;
          const domain = this.getDomainFromUrl(env.url);

          // 1. Delete CyberPanel Website
          if (server.cyberpanel_login) {
            const raw = this.encryption.decrypt(server.cyberpanel_login as string);
            const cpCreds = JSON.parse(raw) as CpCreds;

            this.logger.log(`Deleting CyberPanel website ${domain} for env ${env.id}`);
            try {
              await callCpApi(cpCreds, "/api/deleteWebsite", {
                domainName: domain,
              });
            } catch (apiErr) {
              this.logger.error(`CyberPanel deleteWebsite API call failed for domain ${domain}: ${apiErr instanceof Error ? apiErr.message : String(apiErr)}`);
            }
          } else {
            this.logger.warn(`Server ${server.id} has no CyberPanel credentials — website deletion skipped`);
          }

          // 2. Drop database & database user
          if (env.wp_db_credentials) {
            try {
              const dbName = this.encryption.decrypt(env.wp_db_credentials.db_name_encrypted);
              const dbUser = this.encryption.decrypt(env.wp_db_credentials.db_user_encrypted);

              const safeIdentifier = /^[a-zA-Z0-9_-]{1,64}$/;
              if (!safeIdentifier.test(dbName)) {
                throw new Error(`Database name '${dbName}' contains unsafe characters`);
              }
              if (!safeIdentifier.test(dbUser)) {
                throw new Error(`Database user '${dbUser}' contains unsafe characters`);
              }

              this.logger.log(`Dropping database ${dbName} and user ${dbUser} on server ${server.id}`);
              const sshConfig = await this.sshKey.getSshConfig(server);
              const executor = createRemoteExecutor(sshConfig);

              this.logger.log(`Attempting CyberPanel CLI database deletion for ${dbName}`);
              const cpCliResult = await executor.execute(`cyberpanel deleteDatabase --databaseName ${shellQuote(dbName)}`);
              if (cpCliResult.code === 0) {
                this.logger.log(`Successfully deleted database ${dbName} via CyberPanel CLI`);
              } else {
                this.logger.warn(`CyberPanel CLI database deletion failed (code ${cpCliResult.code}): ${cpCliResult.stderr || cpCliResult.stdout}. Falling back to manual MySQL cleanup.`);

                // 1. Drop the actual database
                await executor.execute(`mysql -e ${shellQuote(`DROP DATABASE IF EXISTS \`${dbName}\`;`)}`).catch((err) => {
                  this.logger.warn(`Failed to drop database \`${dbName}\`: ${err instanceof Error ? err.message : String(err)}`);
                });

                // 2. Drop the local MySQL user
                await executor.execute(`mysql -e ${shellQuote(`DROP USER IF EXISTS '${dbUser}'@'localhost';`)}`).catch((err) => {
                  this.logger.warn(`Failed to drop MySQL user '${dbUser}': ${err instanceof Error ? err.message : String(err)}`);
                });

                // 3. Delete metadata from CyberPanel's internal MySQL system database
                await executor.execute(`mysql -e ${shellQuote(`DELETE FROM cyberpanel.databases_databases WHERE dbname='${dbName}';`)}`).catch((err) => {
                  this.logger.warn(`Failed to delete record from cyberpanel.databases_databases for '${dbName}': ${err instanceof Error ? err.message : String(err)}`);
                });

                // 4. Flush privileges to ensure changes take effect
                await executor.execute(`mysql -e ${shellQuote("FLUSH PRIVILEGES;")}`).catch((err) => {
                  this.logger.warn(`Failed to flush MySQL privileges: ${err instanceof Error ? err.message : String(err)}`);
                });
              }

              this.logger.log(`Successfully completed cleanup for database ${dbName} and user ${dbUser} on server ${server.id}`);
            } catch (dbErr) {
              this.logger.error(`Database/user deletion failed for env ${env.id}: ${dbErr instanceof Error ? dbErr.message : String(dbErr)}`);
            }
          }
        }

        // 3. Delete from DB (Prisma)
        this.logger.log(`EnvironmentDecommission job: Purging environment ${environmentId} from DB`);
        await this.prisma.environment.delete({
          where: { id: BigInt(environmentId) },
        });
      }

      await this.prisma.jobExecution.update({
        where: { id: BigInt(jobExecutionId) },
        data: {
          status: "completed",
          completed_at: new Date(),
          progress: 100,
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`EnvironmentDecommission job failed: ${msg}`);

      await this.prisma.jobExecution.update({
        where: { id: BigInt(jobExecutionId) },
        data: {
          status: "failed",
          last_error: msg,
          completed_at: new Date(),
        },
      });

      throw err;
    }
  }

  private async handleGitDeploy(job: Job) {
    const data = GitDeployPayloadSchema.parse(job.data);
    const {
      environmentId,
      jobExecutionId,
      branch,
      commitSha,
      useLatestRelease,
      releaseTag,
      runComposer = true,
      updateDb = true,
      flushCache = true,
    } = data as {
      environmentId: number;
      jobExecutionId: number;
      branch?: string;
      commitSha?: string;
      useLatestRelease?: boolean;
      releaseTag?: string;
      runComposer?: boolean;
      updateDb?: boolean;
      flushCache?: boolean;
    };

    let envLock: EnvLockHandle | null = null;
    let tracker: StepTracker | null = null;

    try {
      envLock = await acquireEnvLockOrDefer({
        queue: this.projectsQueue ?? this.backupsQueue,
        job,
        environmentId,
        logger: this.logger,
      });

      tracker = await StepTracker.start(
        this.prisma,
        jobExecutionId,
        this.logger,
        job,
      );

      const env = await this.prisma.environment.findUniqueOrThrow({
        where: { id: BigInt(environmentId) },
        include: { server: true, project: true },
      });

      let gitRemoteUrl = env.git_remote_url || "";
      if (!gitRemoteUrl && env.project?.github_repo) {
        gitRemoteUrl = env.project.github_repo.startsWith("http")
          ? env.project.github_repo
          : `https://github.com/${env.project.github_repo}.git`;
      }

      const targetBranch = branch || env.git_branch || "main";
      const deployViaRelease =
        Boolean(useLatestRelease) ||
        Boolean(releaseTag) ||
        (env as { git_deploy_source?: string | null }).git_deploy_source ===
          "latest_release";
      const rootPath = env.root_path?.replace(/\/+$/, "");
      if (!rootPath) throw new Error("Environment root_path is missing");

      await tracker.track({
        step: "Initializing Git deployment",
        level: "info",
        detail: deployViaRelease
          ? `Deploying release ${releaseTag || "(latest tag)"} to ${rootPath}`
          : `Deploying branch "${targetBranch}" to ${rootPath}`,
      });

      const executor = createRemoteExecutor(
        await this.sshKey.getSshConfig(env.server),
      );

      // 1. Verify Git availability on server
      const gitCheck = await executor.execute(
        "command -v git && echo found || echo missing",
      );
      if (gitCheck.stdout.trim().includes("missing")) {
        throw new Error("Git is not installed on the remote server.");
      }

      // Ensure Git does not fail on ownership checks across users (CVE-2022-24765)
      await executor.execute(
        `git config --global --add safe.directory ${shellQuote(rootPath)} 2>/dev/null || true`,
      );

      // 2. Check if rootPath is a Git repository
      const isGitRepo = await executor.execute(
        `test -d ${shellQuote(rootPath + "/.git")} && echo yes || echo no`,
      );

      if (isGitRepo.stdout.trim() !== "yes") {
        if (!gitRemoteUrl) {
          throw new Error(
            "Directory is not a Git repository and no Git remote URL is configured.",
          );
        }
        await tracker.track({
          step: "Initializing Git repository",
          level: "info",
          detail: `Setting remote origin to ${gitRemoteUrl}`,
        });
        const initRes = await executor.execute(
          `cd ${shellQuote(rootPath)} && git init && git remote add origin ${shellQuote(gitRemoteUrl)}`,
        );
        await tracker.trackRequiredCommand(
          "Initialize Git repository",
          `cd ${rootPath} && git init && git remote add origin ${gitRemoteUrl}`,
          initRes,
          0,
          "Git repository initialization failed",
        );
      } else if (gitRemoteUrl) {
        const remoteRes = await executor.execute(
          `cd ${shellQuote(rootPath)} && git remote set-url origin ${shellQuote(gitRemoteUrl)} 2>/dev/null || git remote add origin ${shellQuote(gitRemoteUrl)}`,
        );
        await tracker.trackRequiredCommand(
          "Configure Git remote",
          `git remote set-url origin ${gitRemoteUrl}`,
          remoteRes,
          0,
          "Failed to configure Git remote",
        );
      }

      // 3. Fetch and pull target branch / commit or latest release tag
      let expectedRef: string;
      let checkoutCmd: string;

      if (deployViaRelease) {
        await tracker.track({
          step: "Fetching release tags",
          level: "info",
          detail: releaseTag
            ? `Fetching tag ${releaseTag} from origin`
            : "Fetching tags from origin to resolve latest release",
        });

        const fetchTagsRes = await executor.execute(
          `cd ${shellQuote(rootPath)} && git fetch --tags --force origin`,
        );
        await tracker.trackRequiredCommand(
          "Fetch origin tags",
          "git fetch --tags --force origin",
          fetchTagsRes,
          0,
          "Git fetch --tags failed",
        );

        let resolvedTag = releaseTag?.trim() || "";
        if (!resolvedTag) {
          const latestTagRes = await executor.execute(
            `cd ${shellQuote(rootPath)} && git tag --sort=-v:refname | head -n 1`,
          );
          resolvedTag = latestTagRes.stdout.trim();
        }
        if (
          !resolvedTag ||
          resolvedTag.startsWith("-") ||
          resolvedTag.includes("..") ||
          !/^[A-Za-z0-9._/@-]+$/.test(resolvedTag)
        ) {
          throw new Error(
            resolvedTag
              ? `Unsafe or invalid Git release tag: ${resolvedTag}`
              : "No Git tags/releases found in remote repository",
          );
        }

        const tagRef = `refs/tags/${resolvedTag}`;
        checkoutCmd = commitSha
          ? `cd ${shellQuote(rootPath)} && git checkout --force ${shellQuote(commitSha)} && git reset --hard ${shellQuote(commitSha)}`
          : `cd ${shellQuote(rootPath)} && git checkout --force ${shellQuote(tagRef)} && git reset --hard ${shellQuote(tagRef)}`;
        expectedRef = commitSha || tagRef;

        const checkoutRes = await executor.execute(checkoutCmd);
        await tracker.trackRequiredCommand(
          "Checkout code",
          checkoutCmd,
          checkoutRes,
          0,
          `Git checkout failed for ${resolvedTag}`,
        );
      } else {
        await tracker.track({
          step: "Fetching latest changes",
          level: "info",
          detail: `Fetching origin/${targetBranch}`,
        });

        const fetchRes = await executor.execute(
          `cd ${shellQuote(rootPath)} && git fetch origin ${shellQuote(targetBranch)}`,
        );
        await tracker.trackRequiredCommand(
          "Fetch origin",
          `git fetch origin ${targetBranch}`,
          fetchRes,
          0,
          `Git fetch failed for origin/${targetBranch}`,
        );

        if (commitSha) {
          checkoutCmd = `cd ${shellQuote(rootPath)} && git checkout ${shellQuote(commitSha)} && git reset --hard ${shellQuote(commitSha)}`;
        } else {
          checkoutCmd = `cd ${shellQuote(rootPath)} && git checkout -B ${shellQuote(targetBranch)} origin/${shellQuote(targetBranch)} && git reset --hard origin/${shellQuote(targetBranch)}`;
        }
        expectedRef = commitSha || `origin/${targetBranch}`;

        const checkoutRes = await executor.execute(checkoutCmd);
        await tracker.trackRequiredCommand(
          "Checkout code",
          checkoutCmd,
          checkoutRes,
          0,
          `Git checkout failed for ${commitSha ?? targetBranch}`,
        );
      }

      // Verify current HEAD matches requested revision BEFORE recording deployment
      const revRes = await executor.execute(
        `cd ${shellQuote(rootPath)} && git rev-parse HEAD && git rev-parse ${shellQuote(expectedRef)}`,
      );
      await tracker.trackRequiredCommand(
        "Verify revision",
        `git rev-parse HEAD && git rev-parse ${expectedRef}`,
        revRes,
        0,
        `Failed to verify checked-out Git revision for ${expectedRef}`,
      );

      const revLines = revRes.stdout
        .trim()
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      const deployedSha = revLines[0] ?? "";
      const expectedSha = revLines[1];

      if (!deployedSha) {
        throw new Error(
          `Git revision verification returned an empty HEAD commit for ${expectedRef}`,
        );
      }
      if (expectedSha && deployedSha !== expectedSha) {
        throw new Error(
          `Checked-out HEAD (${deployedSha}) does not match expected revision ${expectedRef} (${expectedSha})`,
        );
      }
      if (commitSha) {
        const headLower = deployedSha.toLowerCase();
        const reqLower = commitSha.toLowerCase();
        if (!headLower.startsWith(reqLower) && !reqLower.startsWith(headLower)) {
          throw new Error(
            `Checked-out HEAD (${deployedSha}) does not match requested commit (${commitSha})`,
          );
        }
      }

      const logRes = await executor.execute(
        `cd ${shellQuote(rootPath)} && git log -1 --pretty=%B`,
      );
      const commitMsg = logRes.stdout.trim().split("\n")[0] || "";

      await tracker.track({
        step: "Code deployed",
        level: "info",
        detail: `Commit: ${deployedSha.slice(0, 7)} — ${commitMsg}`,
      });

      // 4. Run Composer if enabled
      if (runComposer) {
        const composerFileCheck = await executor.execute(
          `test -f ${shellQuote(rootPath + "/composer.json")} && echo found || echo missing`,
        );
        if (composerFileCheck.stdout.trim() === "found") {
          await tracker.track({
            step: "Running composer install",
            level: "info",
            detail: "composer install --no-dev --optimize-autoloader --no-interaction",
          });
          const composerPhpBin = await resolveSitePhpBinary(
            executor,
            rootPath,
            ["json", "curl", "zip"],
          ).catch(() => null);
          const composerCmd = composerPhpBin
            ? `${shellQuote(composerPhpBin)} "$(command -v composer)"`
            : "composer";
          const compRes = await executor.execute(
            `cd ${shellQuote(rootPath)} && ${composerCmd} install --no-dev --optimize-autoloader --no-interaction 2>&1`,
          );
          await tracker.trackRequiredCommand(
            "Composer install",
            "composer install --no-dev",
            compRes,
            0,
            `Code checked out (${deployedSha.slice(0, 7)}), but composer install failed`,
          );
        }
      }

      // 5. Run WP Core update-db & flush caches
      const wpCorePath = await resolveWpCorePath(executor, rootPath);
      const wpCli = await WpCliBuilder.create(executor, wpCorePath);
      if (updateDb) {
        await tracker.track({
          step: "Running database migrations",
          level: "info",
          detail: "wp core update-db",
        });
        const dbRes = await executor.execute(
          wpCli.buildCommand("core update-db --skip-themes --skip-plugins"),
        );
        await tracker.trackRequiredCommand(
          "WP DB update",
          "wp core update-db --skip-themes --skip-plugins",
          dbRes,
          0,
          `Code checked out (${deployedSha.slice(0, 7)}), but wp core update-db failed`,
        );
      }

      if (flushCache) {
        await tracker.track({
          step: "Flushing caches and rewrites",
          level: "info",
        });
        await executor
          .execute(
            wpCli.buildCommand("cache flush --skip-themes --skip-plugins"),
          )
          .catch(() => {});
        await executor
          .execute(
            wpCli.buildCommand("rewrite flush --skip-themes --skip-plugins"),
          )
          .catch(() => {});
      }

      // 6. Fix file permissions & ownership safely without mutating .git or vendor/
      await fixCyberPanelOwnership(executor, rootPath);

      // 7. Update database record for Environment
      await this.prisma.environment.update({
        where: { id: BigInt(environmentId) },
        data: {
          git_current_commit: deployedSha,
          git_last_deployed_at: new Date(),
          ...(env.git_remote_url
            ? {}
            : gitRemoteUrl
              ? { git_remote_url: gitRemoteUrl }
              : {}),
          ...(env.git_branch ? {} : { git_branch: targetBranch }),
        },
      });

      await tracker.complete({ progress: 100 });
      return { success: true, commit: deployedSha, message: commitMsg };
    } catch (err) {
      if (err instanceof DelayedError) {
        throw err;
      }
      if (tracker) {
        await tracker.fail(err, "Git deployment").catch(() => {});
      }
      throw err;
    } finally {
      if (envLock) {
        await envLock.release();
      }
    }
  }

  private async configureBedrockWebRootAndHtaccess(
    executor: ReturnType<typeof createRemoteExecutor>,
    domain: string | null | undefined,
    siteRoot: string,
  ): Promise<void> {
    if (domain) {
      const vhostPath = `/usr/local/lsws/conf/vhosts/${domain}/vhost.conf`;
      const vhostCheck = await executor.execute(
        `test -f ${shellQuote(vhostPath)} && echo yes || echo no`,
      );
      if (vhostCheck.stdout.trim() === "yes") {
        // Point OLS docRoot to $VH_ROOT/public_html/web so .env and composer.json are never public
        await executor.execute(
          `sed -i -E 's|^([[:space:]]*docRoot[[:space:]]+\\$VH_ROOT/public_html)/?[[:space:]]*$|\\1/web|g' ${shellQuote(vhostPath)} || true`,
        );
        await executor.execute(
          `if [ -x /usr/local/lsws/bin/lswsctrl ]; then /usr/local/lsws/bin/lswsctrl reload >/dev/null 2>&1 || true; else touch /tmp/lshttpd/bak_cmd 2>/dev/null || systemctl reload lsws 2>/dev/null || true; fi`,
        );
      }
    }

    await executor.execute(
      `chmod 640 ${shellQuote(siteRoot + "/.env")} 2>/dev/null || true`,
    );

    const rootHtaccess = `${siteRoot}/.htaccess`;
    const rootHtaccessRules = [
      "<IfModule mod_rewrite.c>",
      "RewriteEngine On",
      "RewriteRule ^(.*)$ web/$1 [L]",
      "</IfModule>",
    ].join("\n");
    await executor.execute(
      `if [ ! -f ${shellQuote(rootHtaccess)} ]; then printf '%s\\n' ${shellQuote(rootHtaccessRules)} > ${shellQuote(rootHtaccess)}; fi`,
    );

    const webDir = `${siteRoot}/web`;
    const webHtaccess = `${webDir}/.htaccess`;
    const webHtaccessRules = [
      "# BEGIN WordPress",
      "<IfModule mod_rewrite.c>",
      "RewriteEngine On",
      "RewriteBase /",
      "RewriteRule ^index\\.php$ - [L]",
      "RewriteCond %{REQUEST_FILENAME} !-f",
      "RewriteCond %{REQUEST_FILENAME} !-d",
      "RewriteRule . /index.php [L]",
      "</IfModule>",
      "# END WordPress",
    ].join("\n");
    await executor.execute(
      `if [ -d ${shellQuote(webDir)} ] && [ ! -f ${shellQuote(webHtaccess)} ]; then printf '%s\\n' ${shellQuote(webHtaccessRules)} > ${shellQuote(webHtaccess)}; fi`,
    );
  }
}
