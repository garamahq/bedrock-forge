import { applyEnvironmentHardeningActions } from "./hardening-actions";

describe("hardening-actions shell safety (#152)", () => {
  it("single-quotes paths and uses DISALLOW_FILE_EDIT in DISABLE_FILE_EDITOR", async () => {
    const executed: string[] = [];
    const exec = {
      execute: jest.fn().mockImplementation((cmd: string) => {
        executed.push(cmd);
        if (cmd.includes("echo \"bedrock\"")) {
          return Promise.resolve({ code: 0, stdout: "standard\n", stderr: "" });
        }
        if (cmd.includes("echo yes || echo no")) {
          return Promise.resolve({ code: 0, stdout: "no\n", stderr: "" });
        }
        if (cmd.startsWith("grep ")) {
          return Promise.resolve({ code: 1, stdout: "", stderr: "" });
        }
        return Promise.resolve({ code: 0, stdout: "", stderr: "" });
      }),
    };

    const adversarialRoot = '/home/site/$(id) "quoted"';
    const results = await applyEnvironmentHardeningActions(
      exec,
      adversarialRoot,
      ["DISABLE_FILE_EDITOR", "BLOCK_XMLRPC"],
    );

    expect(results).toHaveLength(2);
    expect(results.every((r) => r.status === "applied")).toBe(true);

    const grepCmd = executed.find((c) => c.includes("DISALLOW_FILE_EDIT") && c.startsWith("grep"));
    expect(grepCmd).toBeDefined();
    expect(grepCmd).not.toContain("WP_DISALLOW_FILE_EDIT");
    expect(grepCmd).toContain(`'${adversarialRoot}/wp-config.php'`);

    const xmlrpcCmd = executed.find((c) => c.includes("Block xmlrpc.php"));
    expect(xmlrpcCmd).toBeDefined();
    expect(xmlrpcCmd).toContain(`>> '${adversarialRoot}/.htaccess'`);
    expect(xmlrpcCmd).not.toContain(`"${adversarialRoot}/.htaccess"`);
  });
});
