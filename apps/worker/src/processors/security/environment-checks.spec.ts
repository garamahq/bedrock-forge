import {
  runBackdoorSearch,
  runPluginAudit,
  runProjectMalware,
  runWpAudit,
} from "./environment-checks";

describe("environment-checks Bedrock & WP-CLI resolution", () => {
  it("runs WP-CLI admin user audit when which wp outputs a path", async () => {
    const executedCmds: string[] = [];
    const mockExec = {
      execute: jest.fn().mockImplementation((cmd: string) => {
        executedCmds.push(cmd);
        if (cmd.includes("wp-config.php")) {
          return Promise.resolve({ code: 0, stdout: "found\n", stderr: "" });
        }
        if (cmd.includes("stat -c '%a'")) {
          return Promise.resolve({ code: 0, stdout: "440\n", stderr: "" });
        }
        if (cmd.includes("which wp")) {
          return Promise.resolve({
            code: 0,
            stdout: "/usr/local/bin/wp\n",
            stderr: "",
          });
        }
        if (cmd.includes("wp-includes/version.php")) {
          return Promise.resolve({
            code: 0,
            stdout: cmd.includes("/var/www/bedrock/web/wp/wp-includes/version.php")
              ? "found\n"
              : "missing\n",
            stderr: "",
          });
        }
        if (cmd.includes("user list")) {
          return Promise.resolve({
            code: 0,
            stdout: JSON.stringify([
              {
                ID: 1,
                user_login: "intruder",
                user_email: "bad@example.com",
                user_registered: new Date().toISOString(),
              },
            ]),
            stderr: "",
          });
        }
        return Promise.resolve({ code: 0, stdout: "", stderr: "" });
      }),
    };

    const findings = await runWpAudit(mockExec, "/var/www/bedrock/web");
    expect(
      executedCmds.some(
        (c) =>
          c.includes("'/usr/local/bin/wp' user list") &&
          c.includes("--path='/var/www/bedrock/web/wp'"),
      ),
    ).toBe(true);
    expect(findings.some((f) => f.category === "WP_USERS")).toBe(true);
  });

  it("falls back to Bedrock vendor/bin/wp and scans app/mu-plugins in plugin audit", async () => {
    const executedCmds: string[] = [];
    const mockExec = {
      execute: jest.fn().mockImplementation((cmd: string) => {
        executedCmds.push(cmd);
        if (cmd.includes("wp-includes/version.php")) {
          return Promise.resolve({
            code: 0,
            stdout: cmd.includes("/site/web/wp/wp-includes/version.php")
              ? "found\n"
              : "missing\n",
            stderr: "",
          });
        }
        if (cmd.startsWith("test -x ") && cmd.includes("/site/vendor/bin/wp")) {
          return Promise.resolve({ code: 0, stdout: "yes\n", stderr: "" });
        }
        if (cmd.includes("plugin list")) {
          return Promise.resolve({
            code: 0,
            stdout: JSON.stringify([
              {
                name: "old-plugin",
                status: "inactive",
                update: "none",
                version: "1.0.0",
              },
            ]),
            stderr: "",
          });
        }
        if (cmd.includes("/site/web/app/mu-plugins")) {
          if (cmd.includes("find ")) {
            return Promise.resolve({
              code: 0,
              stdout: "/site/web/app/mu-plugins/evil.php\n",
              stderr: "",
            });
          }
          if (cmd.includes("grep ")) {
            return Promise.resolve({
              code: 0,
              stdout: "/site/web/app/mu-plugins/evil.php:1:eval(base64_decode(\n",
              stderr: "",
            });
          }
        }
        return Promise.resolve({ code: 0, stdout: "", stderr: "" });
      }),
    };

    const findings = await runPluginAudit(mockExec, "/site/web");
    expect(
      executedCmds.some(
        (c) =>
          c.includes("'/site/vendor/bin/wp' plugin list") &&
          c.includes("--path='/site/web/wp'"),
      ),
    ).toBe(true);
    expect(findings.some((f) => f.category === "INACTIVE_PLUGINS")).toBe(true);
    expect(
      findings.some(
        (f) =>
          f.category === "SUSPICIOUS_FILES" &&
          f.resource === "/site/web/app/mu-plugins",
      ),
    ).toBe(true);
  });

  it("passes Bedrock corePath to wp core verify-checksums in runBackdoorSearch", async () => {
    const executedCmds: string[] = [];
    const mockExec = {
      execute: jest.fn().mockImplementation((cmd: string) => {
        executedCmds.push(cmd);
        if (cmd.includes("wp-includes/version.php")) {
          return Promise.resolve({
            code: 0,
            stdout: cmd.includes("/site/web/wp/wp-includes/version.php")
              ? "found\n"
              : "missing\n",
            stderr: "",
          });
        }
        if (cmd.includes("which wp")) {
          return Promise.resolve({
            code: 0,
            stdout: "/usr/local/bin/wp\n",
            stderr: "",
          });
        }
        return Promise.resolve({ code: 0, stdout: "", stderr: "" });
      }),
    };

    await runBackdoorSearch(mockExec, "/site/web");
    expect(
      executedCmds.some((c) =>
        c.includes("core verify-checksums --path='/site/web/wp'"),
      ),
    ).toBe(true);
  });

  it("ignores WordPress core shell.php, __MACOSX dot-files, and Silence-is-golden stubs", async () => {
    const mockExec = {
      execute: jest.fn().mockImplementation((cmd: string) => {
        if (cmd.includes('*/uploads/*.php')) {
          return Promise.resolve({
            code: 0,
            stdout: "/site/web/app/uploads/index.php\n",
            stderr: "",
          });
        }
        if (cmd.includes("wc -c < '/site/web/app/uploads/index.php'")) {
          return Promise.resolve({
            code: 0,
            stdout: "28\n<?php\n// Silence is golden.\n",
            stderr: "",
          });
        }
        if (cmd.includes('-name "shell.php"')) {
          return Promise.resolve({
            code: 0,
            stdout: "/site/web/wp/wp-includes/Text/Diff/Engine/shell.php\n",
            stderr: "",
          });
        }
        if (cmd.includes('-name ".*.php"')) {
          return Promise.resolve({
            code: 0,
            stdout: "/site/web/app/plugins/demo/__MACOSX/._demo.php\n",
            stderr: "",
          });
        }
        return Promise.resolve({ code: 0, stdout: "", stderr: "" });
      }),
    };

    const malwareFindings = await runProjectMalware(mockExec, "/site/web");
    expect(malwareFindings.some((f) => f.category === "SUSPICIOUS_FILES")).toBe(
      false,
    );

    const backdoorFindings = await runBackdoorSearch(mockExec, "/site/web");
    expect(
      backdoorFindings.some((f) => f.category === "SUSPICIOUS_FILES"),
    ).toBe(false);
  });

  it("single-quotes site URLs in curl probes and uses DISALLOW_FILE_EDIT (#152)", async () => {
    const executedCmds: string[] = [];
    const mockExec = {
      execute: jest.fn().mockImplementation((cmd: string) => {
        executedCmds.push(cmd);
        if (cmd.includes("test -f '/site/wp-config.php'")) {
          return Promise.resolve({
            code: 0,
            stdout: "found\n",
            stderr: "",
          });
        }
        if (cmd.includes("which wp")) {
          return Promise.resolve({
            code: 0,
            stdout: "/usr/local/bin/wp\n",
            stderr: "",
          });
        }
        if (cmd.includes("option get siteurl")) {
          return Promise.resolve({
            code: 0,
            stdout: 'https://example.test/$(id)"\n',
            stderr: "",
          });
        }
        if (cmd.includes("cat '/site/wp-config.php'")) {
          return Promise.resolve({
            code: 0,
            stdout: "<?php\ndefine('WP_DEBUG', false);\n",
            stderr: "",
          });
        }
        return Promise.resolve({ code: 0, stdout: "", stderr: "" });
      }),
    };

    const findings = await runWpAudit(mockExec, "/site");
    expect(
      executedCmds.some((c) =>
        c.includes("curl -s -o /dev/null -w \"%{http_code}\" --max-time 10 'https://example.test/$(id)\"/xmlrpc.php'"),
      ),
    ).toBe(true);
    const fileEditorFinding = findings.find((f) =>
      f.title.includes("file editor is enabled"),
    );
    expect(fileEditorFinding?.remediation).toContain("DISALLOW_FILE_EDIT");
    expect(fileEditorFinding?.remediation).not.toContain("WP_DISALLOW_FILE_EDIT");
  });
});
