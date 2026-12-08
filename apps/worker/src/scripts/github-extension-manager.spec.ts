/// <reference types="jest" />

import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { execFileSync, spawnSync } from "child_process";
import { tmpdir } from "os";
import { join, resolve } from "path";

const manager = resolve(__dirname, "../../scripts/github-extension-manager.php");

function fixture(valid = true) {
  const root = mkdtempSync(join(tmpdir(), "forge-github-extension-"));
  const site = join(root, "site");
  const repo = join(root, "repo");
  const bin = join(root, "bin");
  mkdirSync(join(site, "web/app/plugins"), { recursive: true });
  mkdirSync(join(site, "web/app/themes/divi"), { recursive: true });
  mkdirSync(repo);
  mkdirSync(bin);
  writeFileSync(join(site, "web/app/themes/divi/style.css"), "Theme Name: Divi\ncustom=true\n");
  writeFileSync(join(repo, valid ? "secure-guard.php" : "readme.txt"), valid ? "<?php\n/* Plugin Name: Secure Guard */\n" : "invalid\n");
  const git = join(bin, "git");
  writeFileSync(git, `#!/usr/bin/env bash\nset -e\nif [ "$1" = "clone" ]; then echo "$*" > "$FAKE_GIT_LOG"; dest="\${@: -1}"; mkdir -p "$dest"; cp -a "$FAKE_GIT_REPO"/. "$dest"/; exit 0; fi\nif [ "$1" = "-C" ]; then echo 0123456789abcdef0123456789abcdef01234567; exit 0; fi\nexit 2\n`);
  chmodSync(git, 0o755);
  return { root, site, repo, gitLog: join(root, "git.log"), env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_GIT_REPO: repo, FAKE_GIT_LOG: join(root, "git.log") } };
}

function run(site: string, env: NodeJS.ProcessEnv, action = "add", tag?: string) {
  const args = [manager, `--action=${action}`, `--docroot=${site}`, "--slug=wp-secure-guard", "--repo-url=https://github.com/satusdev/wp-secure-guard.git", "--repo-path=.", "--type=plugin"];
  if (tag) args.push(`--tag=${tag}`);
  return execFileSync("php", args, { env, encoding: "utf8" });
}

const hasPhp = (() => {
  try {
    const res = spawnSync("php", ["-v"]);
    return res.status === 0;
  } catch {
    return false;
  }
})();

const suite = hasPhp ? describe : describe.skip;

suite("atomic GitHub extension manager", () => {
  it("installs only the requested plugin and preserves Divi byte-for-byte", () => {
    const f = fixture();
    try {
      const before = readFileSync(join(f.site, "web/app/themes/divi/style.css"), "utf8");
      expect(JSON.parse(run(f.site, f.env))).toMatchObject({ success: true, commit: "0123456789abcdef0123456789abcdef01234567" });
      expect(readFileSync(join(f.site, "web/app/themes/divi/style.css"), "utf8")).toBe(before);
      expect(existsSync(join(f.site, "web/app/plugins/wp-secure-guard/secure-guard.php"))).toBe(true);
      expect(JSON.parse(readFileSync(join(f.site, "web/app/plugins/wp-secure-guard/.bedrock-forge-source.json"), "utf8"))).toMatchObject({ repo_url: "https://github.com/satusdev/wp-secure-guard.git" });
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  });

  it("clones the requested release tag via --branch and records release_tag in metadata", () => {
    const f = fixture();
    try {
      const res = JSON.parse(run(f.site, f.env, "add", "v2.3.0"));
      expect(res).toMatchObject({ success: true, tag: "v2.3.0" });
      expect(readFileSync(f.gitLog, "utf8")).toContain("--branch v2.3.0");
      expect(
        JSON.parse(
          readFileSync(
            join(f.site, "web/app/plugins/wp-secure-guard/.bedrock-forge-source.json"),
            "utf8",
          ),
        ),
      ).toMatchObject({ release_tag: "v2.3.0" });
    } finally {
      rmSync(f.root, { recursive: true, force: true });
    }
  });

  it("restores the previous plugin when staged validation fails", () => {
    const f = fixture(false);
    try {
      const existing = join(f.site, "web/app/plugins/wp-secure-guard");
      mkdirSync(existing);
      writeFileSync(join(existing, "secure-guard.php"), "<?php /* Plugin Name: Old Secure Guard */");
      expect(() => run(f.site, f.env, "update")).toThrow();
      expect(readFileSync(join(existing, "secure-guard.php"), "utf8")).toContain("Old Secure Guard");
      expect(existsSync(join(f.site, "web/app/themes/divi/style.css"))).toBe(true);
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  });
});
