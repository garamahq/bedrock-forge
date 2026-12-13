import {
  shellQuote,
  flipProtocol,
  createRemoteMyCnf,
  cleanupRemoteMyCnf,
  buildMysqlCliCommand,
  verifyRemoteMysqlAuth,
  isValidTableName,
  sanitizeTableList,
  pushRemoteScript,
  detectSiteOwnerAndGroup,
  fixCyberPanelOwnership,
  resolveWpCorePath,
  buildWpCliPrefix,
  WpCliBuilder,
  ComposerCommandBuilder,
  resolveSitePhpBinary,
  didComposerMutatePackages,
} from "./processor-utils";
import { RemoteExecutorService } from "@bedrock-forge/remote-executor";

// Mock fs/promises for pushRemoteScript
jest.mock("fs/promises", () => ({
  readFile: jest.fn().mockResolvedValue(Buffer.from("fake content")),
}));

describe("shellQuote", () => {
  it("wraps a plain string in single quotes", () => {
    expect(shellQuote("hello")).toBe("'hello'");
  });

  it("escapes embedded single quotes", () => {
    expect(shellQuote("it's")).toBe("'it'\\''s'");
  });

  it("handles empty string", () => {
    expect(shellQuote("")).toBe("''");
  });

  it("handles strings with spaces and special chars", () => {
    const result = shellQuote("path with spaces & $VARS");
    expect(result).toBe("'path with spaces & $VARS'");
  });

  it("handles multiple single quotes", () => {
    expect(shellQuote("a'b'c")).toBe("'a'\\''b'\\''c'");
  });
});

describe("flipProtocol", () => {
  it("flips https to http", () => {
    expect(flipProtocol("https://example.com")).toBe("http://example.com");
  });

  it("flips http to https", () => {
    expect(flipProtocol("http://example.com")).toBe("https://example.com");
  });

  it("returns null for non-http/https URL", () => {
    expect(flipProtocol("ftp://example.com")).toBeNull();
  });

  it("returns null for bare domain", () => {
    expect(flipProtocol("example.com")).toBeNull();
  });

  it("preserves path and query string when flipping", () => {
    expect(flipProtocol("https://example.com/path?foo=bar")).toBe(
      "http://example.com/path?foo=bar",
    );
  });
});

describe("createRemoteMyCnf & cleanupRemoteMyCnf", () => {
  let mockExecutor: jest.Mocked<any>;

  beforeEach(() => {
    mockExecutor = {
      execute: jest.fn().mockResolvedValue({ code: 0, stdout: "", stderr: "" }),
      pushFile: jest.fn().mockResolvedValue(undefined),
    };
  });

  it("creates remote my.cnf file with correct content and permissions", async () => {
    const creds = {
      dbUser: "user",
      dbPassword: "password",
      dbHost: "localhost",
    };
    const remotePath = await createRemoteMyCnf(
      mockExecutor,
      creds,
      123,
      "test",
    );

    expect(remotePath).toContain("/tmp/test_mycnf_123_");
    expect(mockExecutor.pushFile).toHaveBeenCalledWith({
      remotePath,
      content: expect.any(Buffer),
    });
    expect(mockExecutor.execute).toHaveBeenCalledWith(
      `chmod 600 '${remotePath}'`,
    );
  });

  it("can omit the default database when the command supplies it explicitly", async () => {
    await createRemoteMyCnf(
      mockExecutor,
      {
        dbUser: "user",
        dbPassword: "password",
        dbHost: "localhost",
        dbName: "site_db",
      },
      124,
      "test",
      { includeDatabase: false },
    );

    const uploaded = mockExecutor.pushFile.mock.calls[0][0].content.toString();
    expect(uploaded).not.toContain("database=site_db");
    expect(uploaded).toContain("user=user");
  });

  it("parses host:port, Unix sockets, and IPv6 DB_HOST formats in .my.cnf (#66)", async () => {
    await createRemoteMyCnf(
      mockExecutor,
      { dbUser: "u", dbPassword: "p", dbHost: "localhost:/run/mysqld/mysqld.sock" },
      125,
      "test",
    );
    const sockCnf = mockExecutor.pushFile.mock.calls[0][0].content.toString();
    expect(sockCnf).toContain("host=localhost\n");
    expect(sockCnf).toContain("socket=/run/mysqld/mysqld.sock\n");
    expect(sockCnf).not.toContain("port=");

    await createRemoteMyCnf(
      mockExecutor,
      { dbUser: "u", dbPassword: "p", dbHost: "[::1]:3307" },
      126,
      "test",
    );
    const v6Cnf = mockExecutor.pushFile.mock.calls[1][0].content.toString();
    expect(v6Cnf).toContain("host=::1\n");
    expect(v6Cnf).toContain("port=3307\n");
  });

  it("cleans up remote my.cnf file", async () => {
    await cleanupRemoteMyCnf(mockExecutor, "/tmp/stale.cnf");
    expect(mockExecutor.execute).toHaveBeenCalledWith(`rm -f '/tmp/stale.cnf'`);
  });
});

describe("isValidTableName & sanitizeTableList", () => {
  it("validates table names correctly", () => {
    expect(isValidTableName("wp_posts")).toBe(true);
    expect(isValidTableName("wp_users$test")).toBe(true);
    expect(isValidTableName("wp_posts; DROP TABLE wp_users;")).toBe(false);
    expect(isValidTableName("wp_posts ")).toBe(false);
  });

  it("filters and normalizes table lists", () => {
    const list = [
      " wp_posts ",
      "wp_posts",
      "wp_users; DROP TABLE",
      "wp_comments",
    ];
    expect(sanitizeTableList(list)).toEqual(["wp_posts", "wp_comments"]);
  });
});

describe("pushRemoteScript", () => {
  it("pushes local script to remote path", async () => {
    const mockExecutor = {
      pushFile: jest.fn().mockResolvedValue(undefined),
    } as any;

    await pushRemoteScript(mockExecutor, "/local/path.php", "/remote/path.php");
    expect(mockExecutor.pushFile).toHaveBeenCalledWith({
      remotePath: "/remote/path.php",
      content: expect.any(Buffer),
    });
  });
});

describe("WpCliBuilder", () => {
  it("constructs correct wp-cli commands", () => {
    const builder = new WpCliBuilder(
      "sudo -u user",
      "",
      "/bin/lsphp",
      "/bin/wp",
      "/var/www",
    );
    const cmd = builder.buildCommand("plugin list");
    expect(cmd).toBe(
      "sudo -u user '/bin/lsphp' '/bin/wp' plugin list --path='/var/www' 2>&1",
    );
  });

  it("does not double-append path if it is already present in args", () => {
    const builder = new WpCliBuilder(
      "sudo -u user",
      "",
      "/bin/lsphp",
      "/bin/wp",
      "/var/www",
    );
    const cmd = builder.buildCommand("plugin list --path='/var/www'");
    expect(cmd).toBe(
      "sudo -u user '/bin/lsphp' '/bin/wp' plugin list --path='/var/www' 2>&1",
    );
  });

  it("builds cd command correctly", () => {
    const builder = new WpCliBuilder(
      "sudo -u user",
      "--allow-root",
      null,
      null,
      "/var/www",
    );
    const cmd = builder.buildCdCommand("plugin list");
    expect(cmd).toBe("cd '/var/www' && wp plugin list --allow-root 2>&1");
  });

  it("creates builder via static method by detecting prefix", async () => {
    const mockExecutor = {
      execute: jest
        .fn()
        .mockResolvedValue({ code: 0, stdout: "site_user", stderr: "" }),
    } as any;
    const builder = await WpCliBuilder.create(mockExecutor, "/var/www");
    expect(builder.prefix).toBe("sudo -u site_user");
    expect(builder.allowRootFlag).toBe("");
  });

  it("falls back to Bedrock composer vendor/bin/wp without sudo when already running as owner", async () => {
    const mockExecutor = {
      execute: jest.fn().mockImplementation((cmd: string) => {
        if (cmd.startsWith("stat -c '%U'")) {
          return Promise.resolve({ code: 0, stdout: "siteuser\n", stderr: "" });
        }
        if (cmd === "id -u && id -un") {
          return Promise.resolve({ code: 0, stdout: "1000\nsiteuser\n", stderr: "" });
        }
        if (cmd.includes("/home/site/public_html/vendor/bin/wp")) {
          return Promise.resolve({ code: 0, stdout: "yes\n", stderr: "" });
        }
        return Promise.resolve({ code: 0, stdout: "", stderr: "" });
      }),
    } as any;

    const info = await buildWpCliPrefix(
      mockExecutor,
      "/home/site/public_html/web/wp",
    );
    expect(info.prefix).toBe("");
    expect(info.allowRootFlag).toBe("");
    expect(info.wpBin).toBe("/home/site/public_html/vendor/bin/wp");

    const builder = new WpCliBuilder(
      info.prefix,
      info.allowRootFlag,
      "/usr/local/lsws/lsphp83/bin/lsphp",
      info.wpBin,
      "/home/site/public_html/web/wp",
    );
    expect(builder.buildCommand("core version")).toBe(
      "env WP_CLI_PHP='/usr/local/lsws/lsphp83/bin/lsphp' '/home/site/public_html/vendor/bin/wp' core version --path='/home/site/public_html/web/wp' 2>&1",
    );
  });

  it("resolves WordPress core path for Bedrock project root, Bedrock web docroot, and standard WP", async () => {
    const mockExecutor = {
      execute: jest.fn().mockImplementation((cmd: string) => {
        if (cmd.includes("/proj/web/wp")) {
          return Promise.resolve({ code: 0, stdout: "bedrock\n", stderr: "" });
        }
        if (cmd.includes("/site/web/wp'")) {
          return Promise.resolve({
            code: 0,
            stdout: "bedrock_docroot\n",
            stderr: "",
          });
        }
        return Promise.resolve({ code: 0, stdout: "standard\n", stderr: "" });
      }),
    } as any;

    expect(await resolveWpCorePath(mockExecutor, "/proj")).toBe("/proj/web/wp");
    expect(await resolveWpCorePath(mockExecutor, "/site/web")).toBe(
      "/site/web/wp",
    );
    expect(await resolveWpCorePath(mockExecutor, "/std")).toBe("/std");
  });
});

describe("ComposerCommandBuilder", () => {
  it("builds basic composer command options", () => {
    const builder = new ComposerCommandBuilder("/tmp/script.php", "/var/www");
    const cmd = builder.build("update-all");
    expect(cmd).toBe(
      "php '/tmp/script.php' --docroot='/var/www' --action='update-all'",
    );
  });

  it("builds composer command with optional package, version, and constraint options", () => {
    const builder = new ComposerCommandBuilder(
      "/tmp/script.php",
      "/var/www",
      "/usr/bin/lsphp",
    );
    const cmd = builder.build("add", {
      package: "wpackagist-plugin/akismet",
      version: "1.2.3",
      constraint: "^1.2",
    });
    expect(cmd).toBe(
      "'/usr/bin/lsphp' '/tmp/script.php' --docroot='/var/www' --action='add' --package='wpackagist-plugin/akismet' --version='1.2.3' --constraint='^1.2'",
    );
  });
});

describe("detectSiteOwnerAndGroup", () => {
  it("detects owner from parent directory and web group", async () => {
    const mockExecutor = {
      execute: jest.fn().mockImplementation((cmd: string) => {
        if (cmd.includes("stat -c '%U' '/home/example.com'")) {
          return Promise.resolve({ code: 0, stdout: "siteuser\n", stderr: "" });
        }
        if (cmd.includes("getent group")) {
          return Promise.resolve({ code: 0, stdout: "nogroup\n", stderr: "" });
        }
        return Promise.resolve({ code: 0, stdout: "", stderr: "" });
      }),
    } as any;

    const result = await detectSiteOwnerAndGroup(
      mockExecutor,
      "/home/example.com/public_html",
    );
    expect(result.owner).toBe("siteuser");
    expect(result.webGroup).toBe("nogroup");
  });

  it("detects owner from /home/<user> path when stat is root and selects nobody on RHEL", async () => {
    const mockExecutor = {
      execute: jest.fn().mockImplementation((cmd: string) => {
        if (cmd.includes("stat -c '%U'")) {
          return Promise.resolve({ code: 0, stdout: "root\n", stderr: "" });
        }
        if (cmd.includes("id -u 'ct_staging'")) {
          return Promise.resolve({ code: 0, stdout: "1001\n", stderr: "" });
        }
        if (cmd.includes("getent group")) {
          return Promise.resolve({ code: 0, stdout: "nobody\n", stderr: "" });
        }
        return Promise.resolve({ code: 0, stdout: "", stderr: "" });
      }),
    } as any;

    const result = await detectSiteOwnerAndGroup(
      mockExecutor,
      "/home/ct_staging/public_html",
    );
    expect(result.owner).toBe("ct_staging");
    expect(result.webGroup).toBe("nobody");
  });
});

describe("fixCyberPanelOwnership", () => {
  it("detects owner, unlocks immutable flags, and sets permissions/ownership", async () => {
    const executedCommands: string[] = [];
    const mockExecutor = {
      execute: jest.fn().mockImplementation((cmd: string) => {
        executedCommands.push(cmd);
        if (cmd.includes("stat -c '%U'")) {
          return Promise.resolve({ code: 0, stdout: "siteuser\n", stderr: "" });
        }
        if (cmd.includes("getent group")) {
          return Promise.resolve({ code: 0, stdout: "nogroup\n", stderr: "" });
        }
        return Promise.resolve({ code: 0, stdout: "", stderr: "" });
      }),
    } as any;

    const result = await fixCyberPanelOwnership(
      mockExecutor,
      "/home/example.com/public_html",
    );

    expect(result.owner).toBe("siteuser");
    expect(result.webGroup).toBe("nogroup");
    expect(executedCommands.some((c) => c.includes("chattr -R -i -a"))).toBe(
      true,
    );
    expect(
      executedCommands.some(
        (c) => c.includes("chown -R 'siteuser:siteuser'") || c.includes("chown -R"),
      ),
    ).toBe(true);
    expect(
      executedCommands.some(
        (c) => c.includes("chown 'siteuser:nogroup'") || c.includes(":nogroup"),
      ),
    ).toBe(true);
    expect(executedCommands.some((c) => c.includes("chmod 440"))).toBe(true);
    expect(executedCommands.some((c) => c.includes("chmod 750"))).toBe(true);
  });

  it("excludes protected paths and preserves executable/private file modes when scoped options are passed (#86)", async () => {
    const executedCommands: string[] = [];
    const mockExecutor = {
      execute: jest.fn().mockImplementation((cmd: string) => {
        executedCommands.push(cmd);
        if (cmd.includes("stat -c '%U'")) {
          return Promise.resolve({ code: 0, stdout: "siteuser\n", stderr: "" });
        }
        if (cmd.includes("getent group")) {
          return Promise.resolve({ code: 0, stdout: "nogroup\n", stderr: "" });
        }
        return Promise.resolve({ code: 0, stdout: "", stderr: "" });
      }),
    } as any;

    await fixCyberPanelOwnership(
      mockExecutor,
      "/home/example.com/public_html",
      undefined,
      {
        excludePaths: [".env", "wp-content/uploads/"],
        preserveExecutable: true,
        preservePrivateFiles: true,
      },
    );

    const findCmd = executedCommands.find((c) => c.includes("-prune"));
    expect(findCmd).toBeDefined();
    expect(findCmd).toContain("/home/example.com/public_html/.env");
    expect(findCmd).toContain("/home/example.com/public_html/wp-content/uploads");
    expect(findCmd).toContain("-perm /111 -exec chmod 755");
    expect(findCmd).toContain("! -perm /111 -perm /077 -exec chmod 644");
    expect(executedCommands.some((c) => c.includes("chattr -R"))).toBe(false);
    expect(executedCommands.some((c) => c.startsWith("chown -R "))).toBe(false);
  });
});

describe("buildMysqlCliCommand & verifyRemoteMysqlAuth (#138)", () => {
  it("isolates mysql and mysqldump commands from /root/.my.cnf via HOME=/nonexistent", () => {
    expect(buildMysqlCliCommand("mysql", "/tmp/test.cnf", "mydb -sN -e 'SELECT 1'")).toBe(
      "HOME=/nonexistent mysql --defaults-extra-file='/tmp/test.cnf' mydb -sN -e 'SELECT 1'",
    );
    expect(
      buildMysqlCliCommand("mysqldump", "/tmp/dump.cnf", "--single-transaction mydb"),
    ).toBe(
      "HOME=/nonexistent mysqldump --defaults-extra-file='/tmp/dump.cnf' --single-transaction mydb",
    );
  });

  it("verifies MySQL authentication in isolation and cleans up temporary .my.cnf", async () => {
    const executed: string[] = [];
    const mockExecutor = {
      pushFile: jest.fn().mockResolvedValue(undefined),
      execute: jest.fn().mockImplementation((cmd: string) => {
        executed.push(cmd);
        if (cmd.includes("SELECT 1")) {
          return Promise.resolve({
            code: 1,
            stdout: "",
            stderr: "ERROR 1045 (28000): Access denied",
          });
        }
        return Promise.resolve({ code: 0, stdout: "", stderr: "" });
      }),
    } as any;

    const result = await verifyRemoteMysqlAuth(
      mockExecutor,
      { dbUser: "u", dbPassword: "bad", dbHost: "localhost", dbName: "db" },
      "job-1",
      "chk",
      { requireDatabase: true },
    );

    expect(result.ok).toBe(false);
    expect(result.error).toContain("Access denied");
    expect(executed.some((c) => c.startsWith("HOME=/nonexistent mysql "))).toBe(true);
    expect(executed.some((c) => c.includes("rm -f "))).toBe(true);
  });
});

describe("resolveSitePhpBinary extension & lsphp fallback ordering", () => {
  it("skips candidates missing curl or zip extensions and picks the first compliant PHP binary", async () => {
    const mockExecutor = {
      execute: jest.fn().mockImplementation((cmd: string) => {
        if (cmd.includes("vhost.conf")) {
          return Promise.resolve({
            code: 0,
            stdout: "/usr/local/lsws/lsphp83/bin/php\n",
            stderr: "",
          });
        }
        if (cmd.includes("[ -f '/usr/local/lsws/lsphp83/bin/php' ]")) {
          return Promise.resolve({ code: 0, stdout: "yes\n", stderr: "" });
        }
        if (cmd.includes("ls /usr/local/lsws/lsphp*/bin/php")) {
          return Promise.resolve({
            code: 0,
            stdout:
              "/usr/local/lsws/lsphp85/bin/php\n/usr/local/lsws/lsphp84/bin/php\n/usr/local/lsws/lsphp83/bin/php\n",
            stderr: "",
          });
        }
        if (cmd.includes("command -v php")) {
          return Promise.resolve({ code: 0, stdout: "/usr/bin/php\n", stderr: "" });
        }
        if (cmd.includes("[ -x ")) {
          return Promise.resolve({ code: 0, stdout: "yes\n", stderr: "" });
        }
        // Simulate lsphp83 missing zip while lsphp84 passes curl+zip
        if (cmd.includes("'/usr/local/lsws/lsphp83/bin/php' -r ")) {
          return Promise.resolve({ code: 1, stdout: "", stderr: "" });
        }
        if (cmd.includes("'/usr/local/lsws/lsphp84/bin/php' -r ")) {
          expect(cmd).toContain("curl");
          expect(cmd).toContain("zip");
          return Promise.resolve({ code: 0, stdout: "", stderr: "" });
        }
        return Promise.resolve({ code: 1, stdout: "", stderr: "" });
      }),
    } as any;

    const bin = await resolveSitePhpBinary(
      mockExecutor,
      "/home/ct.staging.ly/public_html",
      ["json", "curl", "zip"],
    );
    expect(bin).toBe("/usr/local/lsws/lsphp84/bin/php");
  });

  it("prefers stable lsphp84/lsphp83 over bleeding-edge lsphp85 when vhost.conf has no match", async () => {
    const probedOrder: string[] = [];
    const mockExecutor = {
      execute: jest.fn().mockImplementation((cmd: string) => {
        if (cmd.includes("vhost.conf")) {
          return Promise.resolve({ code: 1, stdout: "", stderr: "" });
        }
        if (cmd.includes("ls /usr/local/lsws/lsphp*/bin/php")) {
          return Promise.resolve({
            code: 0,
            stdout:
              "/usr/local/lsws/lsphp85/bin/php\n/usr/local/lsws/lsphp84/bin/php\n/usr/local/lsws/lsphp83/bin/php\n",
            stderr: "",
          });
        }
        if (cmd.includes("command -v php")) {
          return Promise.resolve({ code: 1, stdout: "", stderr: "" });
        }
        if (cmd.includes("[ -x ")) {
          return Promise.resolve({ code: 0, stdout: "no\n", stderr: "" });
        }
        if (cmd.includes(" -r ")) {
          probedOrder.push(cmd);
          return Promise.resolve({ code: 0, stdout: "", stderr: "" });
        }
        return Promise.resolve({ code: 0, stdout: "", stderr: "" });
      }),
    } as any;

    const bin = await resolveSitePhpBinary(mockExecutor, "/var/www/custom", [
      "json",
      "curl",
      "zip",
    ]);
    expect(bin).toBe("/usr/local/lsws/lsphp84/bin/php");
    expect(probedOrder[0]).toContain("lsphp84");
  });
});

describe("didComposerMutatePackages", () => {
  it("returns false when composer failed before modifying packages", () => {
    expect(
      didComposerMutatePackages(
        "Loading composer repositories with package information\nYour requirements could not be resolved to an installable set of packages.",
      ),
    ).toBe(false);
    expect(
      didComposerMutatePackages("Nothing to modify in lock file"),
    ).toBe(false);
  });

  it("returns true when composer installed, upgraded, removed, or wrote lockfile", () => {
    expect(
      didComposerMutatePackages(
        "Upgrading wpackagist-plugin/metform (4.3.8 => 4.3.9)\nWriting lock file",
      ),
    ).toBe(true);
    expect(
      didComposerMutatePackages(
        "Package operations: 1 install, 0 updates, 0 removals",
      ),
    ).toBe(true);
  });
});
