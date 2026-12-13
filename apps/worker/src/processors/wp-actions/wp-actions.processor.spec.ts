import { Test } from "@nestjs/testing";
import { ConfigService } from "@nestjs/config";
import { WpActionsProcessor, parseWpVersion, parseWpUpdatesJson } from "./wp-actions.processor";
import { PrismaService } from "../../prisma/prisma.service";
import { SshKeyService } from "../../services/ssh-key.service";
import { JOB_TYPES } from "@bedrock-forge/shared";
import { createRemoteExecutor } from "@bedrock-forge/remote-executor";

jest.mock("@bedrock-forge/remote-executor", () => ({
  createRemoteExecutor: jest.fn(),
}));

describe("parseWpVersion", () => {
  it("parses a clean version string", () => {
    expect(parseWpVersion("6.4.3")).toBe("6.4.3");
    expect(parseWpVersion("  6.4.3 \n")).toBe("6.4.3");
  });

  it("handles PHP warning prepended to version string", () => {
    const stdout = `
PHP Warning: Deprecated: Requests_Cookie_Jar::offsetExists() in /var/www/wp/wp-includes/Requests/Cookie/Jar.php on line 36
6.4.3
    `;
    expect(parseWpVersion(stdout)).toBe("6.4.3");
  });

  it("handles multiple warnings and a trailing version", () => {
    const stdout = `
Deprecated: Return type of Requests_Cookie_Jar::offsetExists($key)
PHP Deprecated: Automatically populating $HTTP_RAW_POST_DATA
6.5-RC1
    `;
    expect(parseWpVersion(stdout)).toBe("6.5-RC1");
  });

  it("parses $wp_version = '6.4.3'; from version.php format", () => {
    const stdout = "$wp_version = '6.4.3';";
    expect(parseWpVersion(stdout)).toBe("6.4.3");
  });

  it("returns empty string if no line matches plausible version pattern", () => {
    expect(parseWpVersion("some random stdout line")).toBe("");
    expect(parseWpVersion("")).toBe("");
    expect(parseWpVersion("PHP 8.3.6 (cli) (built: Apr 15 2024)")).toBe("");
    expect(parseWpVersion("mysql  Ver 8.0.36 for Linux on x86_64")).toBe("");
  });
});

describe("parseWpUpdatesJson", () => {
  it("parses clean JSON array", () => {
    const json = '[{"version":"6.5","update_type":"major"}]';
    expect(parseWpUpdatesJson(json)).toEqual([
      { version: "6.5", update_type: "major" },
    ]);
  });

  it("parses JSON array with prepended warnings", () => {
    const stdout = `
PHP Warning: Some notice here
[{"version":"6.5","update_type":"major"}]
    `;
    expect(parseWpUpdatesJson(stdout)).toEqual([
      { version: "6.5", update_type: "major" },
    ]);
  });

  it("throws on invalid JSON that does not contain array markers", () => {
    expect(() => parseWpUpdatesJson("not a json array")).toThrow();
  });
});

describe("WpActionsProcessor - processCoreCheck & processCoreUpdate", () => {
  let processor: WpActionsProcessor;
  let prisma: any;
  let executor: any;

  beforeEach(async () => {
    prisma = {
      jobExecution: {
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn().mockResolvedValue({ id: BigInt(99) }),
      },
      environment: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: BigInt(3),
          root_path: "/var/www/site",
          server: {
            ip_address: "1.2.3.4",
            ssh_port: 22,
            ssh_user: "siteuser",
          },
        }),
      },
      stepLog: {
        create: jest.fn().mockResolvedValue({}),
      },
      commandExecution: {
        create: jest.fn().mockResolvedValue({}),
      },
    };

    executor = {
      execute: jest.fn().mockImplementation((cmd: string) => {
        if (cmd.includes("[ -d ")) {
          return Promise.resolve({ code: 0, stdout: "bedrock", stderr: "" });
        }
        if (cmd.includes("stat -c '%U'")) {
          return Promise.resolve({ code: 0, stdout: "siteuser", stderr: "" });
        }
        if (cmd.includes("core version")) {
          return Promise.resolve({
            code: 0,
            stdout: "PHP Warning: notice\n6.4.3\n",
            stderr: "",
          });
        }
        if (cmd.includes("core check-update")) {
          return Promise.resolve({
            code: 0,
            stdout: 'PHP Notice: deprecation\n[{"version":"6.5","update_type":"major"}]\n',
            stderr: "",
          });
        }
        if (cmd.includes("core update ")) {
          return Promise.resolve({
            code: 0,
            stdout: "WordPress updated successfully\n",
            stderr: "",
          });
        }
        if (cmd.includes("core update-db")) {
          return Promise.resolve({
            code: 0,
            stdout: "Database updated successfully\n",
            stderr: "",
          });
        }
        return Promise.resolve({ code: 0, stdout: "", stderr: "" });
      }),
    };

    (createRemoteExecutor as jest.Mock).mockReturnValue(executor);

    const module = await Test.createTestingModule({
      providers: [
        WpActionsProcessor,
        { provide: PrismaService, useValue: prisma },
        { provide: ConfigService, useValue: { get: jest.fn().mockReturnValue("/tmp/scripts") } },
        {
          provide: SshKeyService,
          useValue: {
            resolvePrivateKey: jest.fn().mockResolvedValue("fake-key"),
            getSshConfig: jest.fn().mockImplementation(async (server: any) => ({
              host: server.ip_address,
              port: server.ssh_port,
              username: server.ssh_user,
              privateKey: "fake-key",
            })),
          },
        },
      ],
    }).compile();

    processor = module.get(WpActionsProcessor);
  });

  it("performs wp core-check successfully with warned outputs", async () => {
    const job = {
      id: "job-check-1",
      name: JOB_TYPES.WP_CORE_CHECK,
      data: { environmentId: 3, jobExecutionId: 101 },
      updateProgress: jest.fn(),
    } as any;

    const result = await processor.process(job);

    expect(result).toEqual({
      current_version: "6.4.3",
      updates: [{ version: "6.5", update_type: "major" }],
    });
    expect(prisma.jobExecution.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: BigInt(101), status: { in: ["queued", "active"] } },
        data: expect.objectContaining({
          status: "completed",
          execution_log: {
            current_version: "6.4.3",
            updates: [{ version: "6.5", update_type: "major" }],
          },
        }),
      }),
    );
    // Regression guard: tracker.track() must NEVER be called after tracker.complete(),
    // otherwise flush() overwrites execution_log with the step array and breaks WpCoreTab.
    const updateManyOrder = prisma.jobExecution.updateMany.mock.invocationCallOrder[0];
    const lastUpdateOrder = Math.max(
      ...prisma.jobExecution.update.mock.invocationCallOrder,
    );
    expect(lastUpdateOrder).toBeLessThan(updateManyOrder);
  });

  it("performs wp core-update successfully and cleans final version", async () => {
    const job = {
      id: "job-update-1",
      name: JOB_TYPES.WP_CORE_UPDATE,
      data: { environmentId: 3, jobExecutionId: 102 },
      updateProgress: jest.fn(),
    } as any;

    const result = await processor.process(job);

    expect(result).toEqual({
      updated: true,
      new_version: "6.4.3",
      update_output: "WordPress updated successfully\n",
      db_update_output: "Database updated successfully\n",
    });
    expect(prisma.jobExecution.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: BigInt(102), status: { in: ["queued", "active"] } },
        data: expect.objectContaining({
          status: "completed",
          execution_log: expect.objectContaining({
            updated: true,
            new_version: "6.4.3",
            update_output: "WordPress updated successfully\n",
            db_update_output: "Database updated successfully\n",
            steps: expect.any(Array),
          }),
        }),
      }),
    );
    const updateManyOrder = prisma.jobExecution.updateMany.mock.invocationCallOrder[0];
    const lastUpdateOrder = Math.max(
      ...prisma.jobExecution.update.mock.invocationCallOrder,
    );
    expect(lastUpdateOrder).toBeLessThan(updateManyOrder);
  });

  it("updates WordPress core via Composer on Bedrock when roots/wordpress is declared", async () => {
    const executedCmds: string[] = [];
    executor.execute.mockImplementation(async (cmd: string) => {
      executedCmds.push(cmd);
      if (cmd.includes("for cf in")) {
        return {
          code: 0,
          stdout:
            'FILE:/var/www/site/composer.json\n{"require":{"roots/wordpress":"^6.7"}}\n',
          stderr: "",
        };
      }
      if (cmd.includes("composer update")) {
        return { code: 0, stdout: "Upgrading roots/wordpress", stderr: "" };
      }
      if (cmd.includes("core update-db")) {
        return { code: 0, stdout: "DB updated", stderr: "" };
      }
      if (cmd.includes("core version")) {
        return { code: 0, stdout: "6.7.2\n", stderr: "" };
      }
      return { code: 0, stdout: "", stderr: "" };
    });

    const job = {
      id: "job-update-bedrock",
      name: JOB_TYPES.WP_CORE_UPDATE,
      data: { environmentId: 3, jobExecutionId: 103 },
      updateProgress: jest.fn(),
    } as any;

    const result = await processor.process(job);

    expect(
      executedCmds.some((c) => c.includes("composer update 'roots/wordpress'")),
    ).toBe(true);
    expect(executedCmds.some((c) => c.includes("core update --skip-plugins"))).toBe(
      false,
    );
    expect(result).toMatchObject({ updated: true, new_version: "6.7.2" });
  });

  it("uses lsphp binary to execute composer phar when available", async () => {
    const executedCmds: string[] = [];
    executor.execute.mockImplementation(async (cmd: string) => {
      executedCmds.push(cmd);
      if (cmd.includes("vhost.conf") || cmd.includes("lsphp*/bin/php")) {
        return {
          code: 0,
          stdout: "/usr/local/lsws/lsphp83/bin/php\n",
          stderr: "",
        };
      }
      if (cmd.includes("for cf in")) {
        return {
          code: 0,
          stdout:
            'FILE:/var/www/site/composer.json\n{"require":{"roots/wordpress":"^6.7"}}\n',
          stderr: "",
        };
      }
      if (cmd.includes("command -v composer")) {
        return { code: 0, stdout: "PHAR:/usr/local/bin/composer", stderr: "" };
      }
      if (cmd.includes("core version")) {
        return { code: 0, stdout: "6.7.12\n", stderr: "" };
      }
      return { code: 0, stdout: "", stderr: "" };
    });

    await processor.process({
      id: "job-lsphp-composer",
      name: JOB_TYPES.WP_CORE_UPDATE,
      data: { environmentId: 3, jobExecutionId: 104 },
      updateProgress: jest.fn(),
    } as any);

    expect(
      executedCmds.some((c) =>
        c.includes(
          "'/usr/local/lsws/lsphp83/bin/php' '/usr/local/bin/composer' update 'roots/wordpress'",
        ),
      ),
    ).toBe(true);
  });

  it("picks an lsphp binary with curl and zip extensions over one lacking them for Composer", async () => {
    const executedCmds: string[] = [];
    let probedLsphp83 = false;
    let probedLsphp82 = false;
    executor.execute.mockImplementation(async (cmd: string) => {
      executedCmds.push(cmd);
      if (cmd.includes("ls /usr/local/lsws/lsphp*/bin/php")) {
        return {
          code: 0,
          stdout:
            "/usr/local/lsws/lsphp83/bin/php\n/usr/local/lsws/lsphp82/bin/php\n",
          stderr: "",
        };
      }
      if (cmd.includes("lsphp83") && cmd.includes(" -r ")) {
        probedLsphp83 = true;
        return { code: 1, stdout: "", stderr: "" };
      }
      if (cmd.includes("lsphp82") && cmd.includes(" -r ")) {
        probedLsphp82 = true;
        expect(cmd).toContain("curl");
        expect(cmd).toContain("zip");
        return { code: 0, stdout: "", stderr: "" };
      }
      if (cmd.includes("for cf in")) {
        return {
          code: 0,
          stdout:
            'FILE:/var/www/site/composer.json\n{"require":{"roots/wordpress":"^6.7"}}\n',
          stderr: "",
        };
      }
      if (cmd.includes("command -v composer")) {
        return { code: 0, stdout: "PHAR:/usr/local/bin/composer", stderr: "" };
      }
      if (cmd.includes("core version")) {
        return { code: 0, stdout: "6.7.12\n", stderr: "" };
      }
      return { code: 0, stdout: "", stderr: "" };
    });

    await processor.process({
      id: "job-lsphp-curl-zip",
      name: JOB_TYPES.WP_CORE_UPDATE,
      data: { environmentId: 3, jobExecutionId: 105 },
      updateProgress: jest.fn(),
    } as any);

    expect(probedLsphp83).toBe(true);
    expect(probedLsphp82).toBe(true);
    expect(
      executedCmds.some((c) =>
        c.includes(
          "'/usr/local/lsws/lsphp82/bin/php' '/usr/local/bin/composer' update 'roots/wordpress'",
        ),
      ),
    ).toBe(true);
  });

  it("widens roots/wordpress constraint when targetVersion exceeds current constraint and rolls back on failure", async () => {
    const executedCmds: string[] = [];
    executor.execute.mockImplementation(async (cmd: string) => {
      executedCmds.push(cmd);
      if (cmd.includes("for cf in")) {
        return {
          code: 0,
          stdout:
            'FILE:/var/www/site/composer.json\n{"require":{"roots/wordpress":"^6.7"}}\n',
          stderr: "",
        };
      }
      if (cmd.includes("composer update")) {
        return { code: 2, stdout: "Network error", stderr: "" };
      }
      return { code: 0, stdout: "", stderr: "" };
    });

    await expect(
      processor.process({
        id: "job-widen-fail",
        name: JOB_TYPES.WP_CORE_UPDATE,
        data: {
          environmentId: 3,
          jobExecutionId: 105,
          targetVersion: "7.1.5",
        },
        updateProgress: jest.fn(),
      } as any),
    ).rejects.toThrow(/Composer core update/i);

    expect(
      executedCmds.some((c) => c.includes('"roots/wordpress": "^7.1"')),
    ).toBe(true);
    expect(
      executedCmds.some((c) =>
        c.includes(
          "cp '/tmp/bf_core_snap_job-widen-fail/composer.json' '/var/www/site/composer.json'",
        ),
      ),
    ).toBe(true);
  });

  it("bypasses unreachable custom repositories during wp:core-update, preserves pretty composer.json, and keeps step trace", async () => {
    const executedCmds: string[] = [];
    const composerJsonObj = {
      repositories: [
        { type: "composer", url: "https://wpackagist.org" },
        { type: "composer", url: "https://packeton.nonexistent.invalid" },
      ],
      require: {
        "roots/wordpress": "6.7.1",
      },
    };
    let composerAttempts = 0;

    executor.execute.mockImplementation(async (cmd: string) => {
      executedCmds.push(cmd);
      if (cmd.includes("for cf in")) {
        return {
          code: 0,
          stdout: `FILE:/var/www/site/composer.json\n${JSON.stringify(composerJsonObj)}\n`,
          stderr: "",
        };
      }
      if (cmd.includes("dns_get_record") || cmd.includes("gethostbyname")) {
        return {
          code: 0,
          stdout: "https://packeton.nonexistent.invalid\n",
          stderr: "",
        };
      }
      if (cmd.includes("composer update")) {
        composerAttempts++;
        if (composerAttempts === 1) {
          return {
            code: 100,
            stdout:
              "In CurlDownloader.php line 371:\n  curl error 6 while downloading https://packeton.nonexistent.invalid/packages.json: Cou\n  ld not resolve host: packeton.nonexistent.invalid\n",
            stderr: "",
          };
        }
        return { code: 0, stdout: "Upgrading roots/wordpress (6.7.1 => 7.1.5)", stderr: "" };
      }
      if (cmd.includes("core version")) {
        return { code: 0, stdout: "7.1.5\n", stderr: "" };
      }
      return { code: 0, stdout: "", stderr: "" };
    });

    const result = (await processor.process({
      id: "job-bypass-repo",
      name: JOB_TYPES.WP_CORE_UPDATE,
      data: {
        environmentId: 3,
        jobExecutionId: 109,
        targetVersion: "7.1.5",
      },
      updateProgress: jest.fn(),
    } as any)) as { updated: boolean; new_version: string };

    expect(result).toMatchObject({ updated: true, new_version: "7.1.5" });
    expect(composerAttempts).toBe(2);
    // Pretty-printed JSON should be written and original repositories restored
    expect(
      executedCmds.some(
        (c) =>
          c.includes('"roots/wordpress": "^7.1"') &&
          c.includes("packeton.nonexistent.invalid"),
      ),
    ).toBe(true);
    const updateCall = (prisma.jobExecution.updateMany as jest.Mock).mock.calls.find(
      (call) => call[0]?.data?.status === "completed",
    );
    expect(updateCall?.[0]?.data?.execution_log?.steps).toBeInstanceOf(Array);
    expect(updateCall[0].data.execution_log.steps.length).toBeGreaterThan(0);
  });

  it("detects composer partial-update lockfile mismatch and throws actionable conflict summary", async () => {
    const mismatchOutput = [
      "Loading composer repositories with package information",
      "Updating dependencies",
      "Your requirements could not be resolved to an installable set of packages.",
      "",
      "  Problem 1",
      "    - Root composer.json requires wpackagist-plugin/contact-form-7 ^6.1, found wpackagist-plugin/contact-form-7[6.1, ..., 6.2.6] but the package is fixed to 5.9.8 (lock file version) by a partial update and that version does not match. Make sure you list it as an argument for the update command.",
      "  Problem 2",
      "    - Root composer.json requires wpackagist-plugin/elementor ^4.1, found wpackagist-plugin/elementor[4.1.0, ..., 4.4.2] but the package is fixed to 3.25.10 (lock file version) by a partial update and that version does not match.",
    ].join("\n");

    executor.execute.mockImplementation(async (cmd: string) => {
      if (cmd.includes("for cf in")) {
        return {
          code: 0,
          stdout:
            'FILE:/var/www/site/composer.json\n{"require":{"roots/wordpress":"^6.7"}}\n',
          stderr: "",
        };
      }
      if (cmd.includes("composer update")) {
        return { code: 2, stdout: mismatchOutput, stderr: "" };
      }
      return { code: 0, stdout: "", stderr: "" };
    });

    await expect(
      processor.process({
        id: "job-mismatch",
        name: JOB_TYPES.WP_CORE_UPDATE,
        data: { environmentId: 3, jobExecutionId: 106 },
        updateProgress: jest.fn(),
      } as any),
    ).rejects.toThrow(
      /Composer lockfile mismatch blocked partial core update.*wpackagist-plugin\/contact-form-7.*wpackagist-plugin\/elementor/i,
    );
  });

  it("includes drifted root packages when syncLockfile is true", async () => {
    const executedCmds: string[] = [];
    const mismatchOutput =
      "Root composer.json requires wpackagist-plugin/contact-form-7 ^6.1, found wpackagist-plugin/contact-form-7[6.1] but the package is fixed to 5.9.8 (lock file version) by a partial update and that version does not match.";
    let updateAttempts = 0;

    executor.execute.mockImplementation(async (cmd: string) => {
      executedCmds.push(cmd);
      if (cmd.includes("for cf in")) {
        return {
          code: 0,
          stdout:
            'FILE:/var/www/site/composer.json\n{"require":{"roots/wordpress":"^6.7"}}\n',
          stderr: "",
        };
      }
      if (cmd.includes("composer update")) {
        updateAttempts++;
        if (updateAttempts === 1) {
          return { code: 2, stdout: mismatchOutput, stderr: "" };
        }
        return { code: 0, stdout: "Upgraded roots/wordpress and contact-form-7", stderr: "" };
      }
      if (cmd.includes("core version")) {
        return { code: 0, stdout: "7.1.5\n", stderr: "" };
      }
      return { code: 0, stdout: "", stderr: "" };
    });

    const result = await processor.process({
      id: "job-sync-lock",
      name: JOB_TYPES.WP_CORE_UPDATE,
      data: {
        environmentId: 3,
        jobExecutionId: 107,
        targetVersion: "7.1.5",
        syncLockfile: true,
      },
      updateProgress: jest.fn(),
    } as any);

    expect(
      executedCmds.some((c) =>
        c.includes(
          "composer update 'roots/wordpress' 'wpackagist-plugin/contact-form-7'",
        ),
      ),
    ).toBe(true);
    expect(result).toMatchObject({ updated: true, new_version: "7.1.5" });
  });

  it("restores composer snapshot and cleans up snapDir if wp core update-db fails", async () => {
    const executedCmds: string[] = [];
    executor.execute.mockImplementation(async (cmd: string) => {
      executedCmds.push(cmd);
      if (cmd.includes("for cf in")) {
        return {
          code: 0,
          stdout:
            'FILE:/var/www/site/composer.json\n{"require":{"roots/wordpress":"^6.7"}}\n',
          stderr: "",
        };
      }
      if (cmd.includes("composer update")) {
        return { code: 0, stdout: "Updated", stderr: "" };
      }
      if (cmd.includes("core update-db")) {
        return { code: 1, stdout: "", stderr: "DB upgrade failed" };
      }
      return { code: 0, stdout: "", stderr: "" };
    });

    await expect(
      processor.process({
        id: "job-db-fail",
        name: JOB_TYPES.WP_CORE_UPDATE,
        data: { environmentId: 3, jobExecutionId: 108 },
        updateProgress: jest.fn(),
      } as any),
    ).rejects.toThrow(/wp core update-db failed/);

    expect(
      executedCmds.some((c) =>
        c.includes(
          "cp '/tmp/bf_core_snap_job-db-fail/composer.json' '/var/www/site/composer.json'",
        ),
      ),
    ).toBe(true);
    expect(
      executedCmds.some((c) => c.includes("rm -rf '/tmp/bf_core_snap_job-db-fail'")),
    ).toBe(true);
  });

  it("restores composer snapshot when site health degrades after wp:core-update", async () => {
    const executedCmds: string[] = [];
    (prisma.environment.findUniqueOrThrow as jest.Mock).mockResolvedValueOnce({
      id: BigInt(3),
      root_path: "/var/www/site",
      url: "https://site.test",
      server: { id: BigInt(1), ip_address: "10.0.0.1" },
    });
    const healthSpy = jest
      .spyOn(processor as unknown as { checkHealth: (u: string) => Promise<unknown> }, "checkHealth")
      .mockResolvedValueOnce({ healthy: true, url: "https://site.test", status: 200, durationMs: 10 })
      .mockResolvedValueOnce({ healthy: false, url: "https://site.test", status: 500, durationMs: 10, reason: "HTTP 500" });

    executor.execute.mockImplementation(async (cmd: string) => {
      executedCmds.push(cmd);
      if (cmd.includes("for cf in")) {
        return {
          code: 0,
          stdout: 'FILE:/var/www/site/composer.json\n{"require":{"roots/wordpress":"^6.7"}}\n',
          stderr: "",
        };
      }
      if (cmd.includes("composer update")) {
        return { code: 0, stdout: "Updated", stderr: "" };
      }
      if (cmd.includes("core version")) {
        return { code: 0, stdout: "7.1.5\n", stderr: "" };
      }
      return { code: 0, stdout: "", stderr: "" };
    });

    await expect(
      processor.process({
        id: "job-health-fail",
        name: JOB_TYPES.WP_CORE_UPDATE,
        data: { environmentId: 3, jobExecutionId: 110 },
        updateProgress: jest.fn(),
      } as any),
    ).rejects.toThrow(/WP Core update broke the site/);

    expect(healthSpy).toHaveBeenCalledTimes(2);
    expect(
      executedCmds.some((c) =>
        c.includes("cp '/tmp/bf_core_snap_job-health-fail/composer.json' '/var/www/site/composer.json'"),
      ),
    ).toBe(true);
    healthSpy.mockRestore();
  });
});
