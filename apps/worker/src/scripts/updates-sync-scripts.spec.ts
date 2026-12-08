/// <reference types="jest" />

import { spawnSync } from "child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";

const updatesCompareScript = resolve(
  __dirname,
  "../../scripts/updates-compare.php",
);
const composerUpdatesSyncScript = resolve(
  __dirname,
  "../../scripts/composer-updates-sync.php",
);

function makeBedrockFixture() {
  const root = mkdtempSync(join(tmpdir(), "bf-updates-sync-"));
  const binDir = join(root, "bin");
  const siteDir = join(root, "site");
  const docroot = join(siteDir, "web");
  const wpIncludes = join(docroot, "wp", "wp-includes");
  const pluginsDir = join(docroot, "app", "plugins");
  const themesDir = join(docroot, "app", "themes");
  const composerLog = join(root, "composer.log");

  mkdirSync(binDir, { recursive: true });
  mkdirSync(wpIncludes, { recursive: true });
  mkdirSync(join(pluginsDir, "akismet"), { recursive: true });
  mkdirSync(join(pluginsDir, "github-helper"), { recursive: true });
  mkdirSync(join(themesDir, "twentytwentyfive"), { recursive: true });
  mkdirSync(join(themesDir, "lamah-custom"), { recursive: true });

  writeFileSync(
    join(wpIncludes, "version.php"),
    "<?php\n$wp_version = '6.7.1';\n",
  );

  writeFileSync(
    join(pluginsDir, "akismet", "akismet.php"),
    "<?php\n/**\n * Plugin Name: Akismet Anti-spam\n * Version: 5.3.5\n * Author: Automattic\n */\n",
  );

  writeFileSync(
    join(pluginsDir, "github-helper", "github-helper.php"),
    "<?php\n/**\n * Plugin Name: GitHub Helper\n * Version: 1.4.2\n * Author: Lamah\n */\n",
  );
  writeFileSync(
    join(pluginsDir, "github-helper", ".bedrock-forge-source.json"),
    JSON.stringify({ repo_url: "https://github.com/lamah/github-helper" }),
  );

  writeFileSync(
    join(themesDir, "twentytwentyfive", "style.css"),
    "/*\nTheme Name: Twenty Twenty-Five\nVersion: 1.0\nAuthor: WordPress\n*/\n",
  );

  writeFileSync(
    join(themesDir, "lamah-custom", "style.css"),
    "/*\nTheme Name: Lamah Custom\nVersion: 2.1.0\nAuthor: Lamah\n*/\n",
  );

  writeFileSync(
    join(siteDir, "composer.json"),
    JSON.stringify(
      {
        name: "lamah/bedrock-site",
        repositories: [
          { type: "composer", url: "https://wpackagist.org" },
          {
            type: "vcs",
            url: "https://github.com/lamah/private-vcs-plugin.git",
          },
        ],
        require: {
          "roots/wordpress": "^6.7",
          "wpackagist-plugin/akismet": "^5.3",
          "wpackagist-theme/twentytwentyfive": "^1.0",
        },
        extra: {
          "installer-paths": {
            "web/app/plugins/{$name}/": ["type:wordpress-plugin"],
            "web/app/themes/{$name}/": ["type:wordpress-theme"],
          },
        },
      },
      null,
      2,
    ) + "\n",
  );

  writeFileSync(
    join(siteDir, "composer.lock"),
    JSON.stringify(
      {
        "content-hash": "abc123def456",
        packages: [
          {
            name: "roots/wordpress",
            version: "6.7.1",
            type: "wordpress-core",
          },
          {
            name: "wpackagist-plugin/akismet",
            version: "5.3.5",
            type: "wordpress-plugin",
          },
          {
            name: "wpackagist-theme/twentytwentyfive",
            version: "1.0.0",
            type: "wordpress-theme",
          },
        ],
      },
      null,
      2,
    ) + "\n",
  );

  const fakeComposer = join(binDir, "composer");
  writeFileSync(
    fakeComposer,
    [
      "#!/usr/bin/env bash",
      'echo "ARGS:$*" >> "$COMPOSER_LOG"',
      'if [ "${FAIL_COMPOSER:-0}" = "1" ]; then',
      '  echo "intentional composer failure" >&2',
      "  exit 2",
      "fi",
      'echo "fake composer ok"',
      "exit 0",
      "",
    ].join("\n"),
  );
  chmodSync(fakeComposer, 0o755);

  return { root, binDir, siteDir, docroot, composerLog };
}

describe("updates-compare.php & composer-updates-sync.php", () => {
  const createdRoots: string[] = [];

  afterEach(() => {
    while (createdRoots.length > 0) {
      const dir = createdRoots.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reads Bedrock core, composer plugins/themes, and custom extensions in updates-compare.php", () => {
    const fx = makeBedrockFixture();
    createdRoots.push(fx.root);

    const res = spawnSync(
      "php",
      [updatesCompareScript, `--docroot=${fx.docroot}`],
      { encoding: "utf8" },
    );

    expect(res.status).toBe(0);
    const parsed = JSON.parse(res.stdout) as {
      is_bedrock: boolean;
      wp_version: string;
      composer_lock_hash: string;
      core: {
        package_name: string | null;
        management: string;
        version: string | null;
        constraint: string | null;
        locked_version: string | null;
      };
      plugins: Array<{
        slug: string;
        package_name: string | null;
        management: string;
        version: string | null;
        locked_version: string | null;
      }>;
      themes: Array<{
        slug: string;
        package_name: string | null;
        management: string;
        version: string | null;
      }>;
    };

    expect(parsed.is_bedrock).toBe(true);
    expect(parsed.wp_version).toBe("6.7.1");
    expect(parsed.composer_lock_hash).toBe("abc123def456");
    expect(parsed.core).toMatchObject({
      package_name: "roots/wordpress",
      management: "composer",
      version: "6.7.1",
      constraint: "^6.7",
      locked_version: "6.7.1",
    });

    const akismet = parsed.plugins.find((p) => p.slug === "akismet");
    expect(akismet).toMatchObject({
      package_name: "wpackagist-plugin/akismet",
      management: "composer",
      version: "5.3.5",
      locked_version: "5.3.5",
    });

    const gh = parsed.plugins.find((p) => p.slug === "github-helper");
    expect(gh).toMatchObject({
      package_name: null,
      management: "custom",
      version: "1.4.2",
    });

    const theme25 = parsed.themes.find((t) => t.slug === "twentytwentyfive");
    expect(theme25).toMatchObject({
      package_name: "wpackagist-theme/twentytwentyfive",
      management: "composer",
      version: "1.0",
    });

    const customTheme = parsed.themes.find((t) => t.slug === "lamah-custom");
    expect(customTheme).toMatchObject({
      package_name: null,
      management: "custom",
      version: "2.1.0",
    });
  });

  it("snapshots, applies selective package updates + VCS repository, and restores on failure", () => {
    const fx = makeBedrockFixture();
    createdRoots.push(fx.root);

    const snapshotDir = `/tmp/bf_updates_snapshot_test_${Date.now()}`;
    const env = {
      ...process.env,
      PATH: `${fx.binDir}:${process.env.PATH ?? ""}`,
      COMPOSER_LOG: fx.composerLog,
    };

    try {
      // 1. Snapshot
      const snapRes = spawnSync(
        "php",
        [
          composerUpdatesSyncScript,
          `--docroot=${fx.docroot}`,
          "--action=snapshot",
          `--snapshot=${snapshotDir}`,
        ],
        { encoding: "utf8", env },
      );
      expect(snapRes.status).toBe(0);
      expect(existsSync(join(snapshotDir, "composer.json"))).toBe(true);
      expect(existsSync(join(snapshotDir, "composer.lock"))).toBe(true);

      // 2. Selective apply with new VCS plugin
      const manifestPath = join(fx.root, "manifest.json");
      writeFileSync(
        manifestPath,
        JSON.stringify({
          packages: {
            "roots/wordpress": { constraint: "6.7.2", repository: null },
            "lamah/private-vcs-plugin": {
              constraint: "1.2.0",
              repository: {
                type: "vcs",
                url: "https://github.com/lamah/new-private-plugin.git",
              },
            },
          },
        }),
      );

      const applyRes = spawnSync(
        "php",
        [
          composerUpdatesSyncScript,
          `--docroot=${fx.docroot}`,
          "--action=apply-selective",
          `--manifest=${manifestPath}`,
        ],
        { encoding: "utf8", env },
      );
      expect(applyRes.status).toBe(0);
      const applyJson = JSON.parse(applyRes.stdout) as { success: boolean };
      expect(applyJson.success).toBe(true);

      const updatedComposer = JSON.parse(
        readFileSync(join(fx.siteDir, "composer.json"), "utf8"),
      ) as {
        require: Record<string, string>;
        repositories: Array<{ url?: string }>;
      };
      expect(updatedComposer.require["roots/wordpress"]).toBe("6.7.2");
      expect(updatedComposer.require["wpackagist-plugin/akismet"]).toBe("^5.3");
      expect(updatedComposer.require["lamah/private-vcs-plugin"]).toBe("1.2.0");
      expect(
        updatedComposer.repositories.some(
          (r) => r.url === "https://github.com/lamah/new-private-plugin.git",
        ),
      ).toBe(true);

      const logContent = readFileSync(fx.composerLog, "utf8");
      expect(logContent).toContain(
        "ARGS:update roots/wordpress lamah/private-vcs-plugin --with-all-dependencies --minimal-changes",
      );

      // 3. Restore snapshot
      const restoreRes = spawnSync(
        "php",
        [
          composerUpdatesSyncScript,
          `--docroot=${fx.docroot}`,
          "--action=restore",
          `--snapshot=${snapshotDir}`,
        ],
        { encoding: "utf8", env },
      );
      expect(restoreRes.status).toBe(0);

      const restoredComposer = JSON.parse(
        readFileSync(join(fx.siteDir, "composer.json"), "utf8"),
      ) as { require: Record<string, string> };
      expect(restoredComposer.require["roots/wordpress"]).toBe("^6.7");
      expect(
        restoredComposer.require["lamah/private-vcs-plugin"],
      ).toBeUndefined();
    } finally {
      rmSync(snapshotDir, { recursive: true, force: true });
    }
  });

  it("reverts composer.json cleanly if composer update fails mid-run", () => {
    const fx = makeBedrockFixture();
    createdRoots.push(fx.root);

    const manifestPath = join(fx.root, "manifest.json");
    writeFileSync(
      manifestPath,
      JSON.stringify({
        packages: {
          "roots/wordpress": { constraint: "6.8.0", repository: null },
        },
      }),
    );

    const res = spawnSync(
      "php",
      [
        composerUpdatesSyncScript,
        `--docroot=${fx.docroot}`,
        "--action=apply-selective",
        `--manifest=${manifestPath}`,
      ],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${fx.binDir}:${process.env.PATH ?? ""}`,
          COMPOSER_LOG: fx.composerLog,
          FAIL_COMPOSER: "1",
        },
      },
    );

    expect(res.status).not.toBe(0);
    const currentComposer = JSON.parse(
      readFileSync(join(fx.siteDir, "composer.json"), "utf8"),
    ) as { require: Record<string, string> };
    expect(currentComposer.require["roots/wordpress"]).toBe("^6.7");
  });

  it("reports invalid composer.json syntax in updates-compare.php instead of silently ignoring it", () => {
    const fx = makeBedrockFixture();
    createdRoots.push(fx.root);
    writeFileSync(join(fx.siteDir, "composer.json"), '{"name":"bad/pkg","require":{');

    const res = spawnSync(
      "php",
      [updatesCompareScript, `--docroot=${fx.docroot}`],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${fx.binDir}:${process.env.PATH ?? ""}`,
          COMPOSER_LOG: fx.composerLog,
        },
      },
    );

    expect(res.status).toBe(0);
    const data = JSON.parse(res.stdout) as {
      is_bedrock: boolean;
      validation?: {
        composer_json_found: boolean;
        json_valid: boolean;
        json_error: string | null;
      };
    };
    expect(data.is_bedrock).toBe(false);
    expect(data.validation?.composer_json_found).toBe(true);
    expect(data.validation?.json_valid).toBe(false);
    expect(data.validation?.json_error).toBeTruthy();
  });

  it("fails fast with structured code when target composer.json has invalid schema before running composer update", () => {
    const fx = makeBedrockFixture();
    createdRoots.push(fx.root);
    writeFileSync(
      join(fx.siteDir, "composer.json"),
      JSON.stringify({ name: "lamah/bad", require: "should-be-object" }),
    );

    const manifestPath = join(fx.root, "manifest.json");
    writeFileSync(
      manifestPath,
      JSON.stringify({
        packages: {
          "roots/wordpress": { constraint: "6.8.0", repository: null },
        },
      }),
    );

    const res = spawnSync(
      "php",
      [
        composerUpdatesSyncScript,
        `--docroot=${fx.docroot}`,
        "--action=apply-selective",
        `--manifest=${manifestPath}`,
      ],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${fx.binDir}:${process.env.PATH ?? ""}`,
          COMPOSER_LOG: fx.composerLog,
        },
      },
    );

    expect(res.status).not.toBe(0);
    const out = JSON.parse(res.stdout) as {
      success: boolean;
      code?: string;
      error?: string;
    };
    expect(out.success).toBe(false);
    expect(out.code).toBe("COMPOSER_VALIDATE_FAILED");
    expect(existsSync(fx.composerLog)).toBe(false);
  });

  it("allows compare and apply-selective when composer validate exits 2 only for lockfile content-hash drift", () => {
    const fx = makeBedrockFixture();
    createdRoots.push(fx.root);

    const fakeComposer = join(fx.binDir, "composer");
    writeFileSync(
      fakeComposer,
      [
        "#!/usr/bin/env bash",
        'echo "ARGS:$*" >> "$COMPOSER_LOG"',
        'if [ "$1" = "validate" ]; then',
        '  echo "./composer.json is valid, but with a few warnings"',
        '  echo "# Lock file errors"',
        '  echo "- The lock file is not up to date with the latest changes in composer.json."',
        "  exit 2",
        "fi",
        'echo "fake composer ok"',
        "exit 0",
        "",
      ].join("\n"),
    );
    chmodSync(fakeComposer, 0o755);

    const env = {
      ...process.env,
      PATH: `${fx.binDir}:${process.env.PATH ?? ""}`,
      COMPOSER_LOG: fx.composerLog,
    };

    const cmpRes = spawnSync(
      "php",
      [updatesCompareScript, `--docroot=${fx.docroot}`],
      { encoding: "utf8", env },
    );
    expect(cmpRes.status).toBe(0);
    const cmpJson = JSON.parse(cmpRes.stdout) as {
      validation?: {
        composer_valid: boolean | null;
        lockfile_out_of_date?: boolean;
        warnings: string[];
        errors: string[];
      };
    };
    expect(cmpJson.validation?.composer_valid).toBe(true);
    expect(cmpJson.validation?.lockfile_out_of_date).toBe(true);
    expect(cmpJson.validation?.errors).toEqual([]);
    expect(cmpJson.validation?.warnings.length).toBeGreaterThan(0);

    const manifestPath = join(fx.root, "manifest.json");
    writeFileSync(
      manifestPath,
      JSON.stringify({
        packages: {
          "roots/wordpress": { constraint: "6.8.0", repository: null },
        },
      }),
    );

    const applyRes = spawnSync(
      "php",
      [
        composerUpdatesSyncScript,
        `--docroot=${fx.docroot}`,
        "--action=apply-selective",
        `--manifest=${manifestPath}`,
      ],
      { encoding: "utf8", env },
    );
    expect(applyRes.status).toBe(0);
    expect(JSON.parse(applyRes.stdout).success).toBe(true);
  });

  it("handles wrapped curl error 6 on dead custom repository by temporarily bypassing for standard packages and restoring repositories", () => {
    const fx = makeBedrockFixture();
    createdRoots.push(fx.root);

    const cjPath = join(fx.siteDir, "composer.json");
    const cj = JSON.parse(readFileSync(cjPath, "utf8")) as {
      repositories: Array<{ type: string; url: string }>;
    };
    cj.repositories.push({
      type: "composer",
      url: "https://packeton.nonexistent.invalid",
    });
    writeFileSync(cjPath, JSON.stringify(cj, null, 2) + "\n");

    const fakeComposer = join(fx.binDir, "composer");
    writeFileSync(
      fakeComposer,
      [
        "#!/usr/bin/env bash",
        'echo "ARGS:$*" >> "$COMPOSER_LOG"',
        'if [ "$1" = "validate" ]; then exit 0; fi',
        'if grep -q "packeton.nonexistent.invalid" composer.json; then',
        '  echo "Loading composer repositories with package information"',
        '  echo "In CurlDownloader.php line 371:"',
        '  echo "  curl error 6 while downloading https://packeton.nonexistent.invalid/packages.json: Cou"',
        '  echo "  ld not resolve host: packeton.nonexistent.invalid"',
        "  exit 100",
        "fi",
        'echo "composer selective ok"',
        "exit 0",
        "",
      ].join("\n"),
    );
    chmodSync(fakeComposer, 0o755);

    const manifestPath = join(fx.root, "manifest.json");
    writeFileSync(
      manifestPath,
      JSON.stringify({
        packages: {
          "roots/wordpress": { constraint: "7.1.5", repository: null },
        },
      }),
    );

    const applyRes = spawnSync(
      "php",
      [
        composerUpdatesSyncScript,
        `--docroot=${fx.docroot}`,
        "--action=apply-selective",
        `--manifest=${manifestPath}`,
      ],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${fx.binDir}:${process.env.PATH ?? ""}`,
          COMPOSER_LOG: fx.composerLog,
        },
      },
    );

    expect(applyRes.status).toBe(0);
    const out = JSON.parse(applyRes.stdout) as {
      success: boolean;
      bypassed_repositories?: string[];
      output?: string;
    };
    expect(out.success).toBe(true);
    expect(out.bypassed_repositories).toContain("packeton.nonexistent.invalid");
    const restored = JSON.parse(readFileSync(cjPath, "utf8")) as {
      repositories: Array<{ url?: string }>;
    };
    expect(
      restored.repositories.some(
        (r) => r.url === "https://packeton.nonexistent.invalid",
      ),
    ).toBe(true);
  });

  it("emits COMPOSER_REPO_UNREACHABLE with mutated=false when a selected custom package needs the dead repository", () => {
    const fx = makeBedrockFixture();
    createdRoots.push(fx.root);

    const cjPath = join(fx.siteDir, "composer.json");
    const cj = JSON.parse(readFileSync(cjPath, "utf8")) as {
      repositories: Array<{ type: string; url: string }>;
    };
    cj.repositories.push({
      type: "composer",
      url: "https://packeton.nonexistent.invalid",
    });
    writeFileSync(cjPath, JSON.stringify(cj, null, 2) + "\n");

    const fakeComposer = join(fx.binDir, "composer");
    writeFileSync(
      fakeComposer,
      [
        "#!/usr/bin/env bash",
        'if [ "$1" = "validate" ]; then exit 0; fi',
        'echo "curl error 6 while downloading https://packeton.nonexistent.invalid/packages.json: Could not resolve host: packeton.nonexistent.invalid" >&2',
        "exit 100",
        "",
      ].join("\n"),
    );
    chmodSync(fakeComposer, 0o755);

    const manifestPath = join(fx.root, "manifest.json");
    writeFileSync(
      manifestPath,
      JSON.stringify({
        packages: {
          "lamah/saga": { constraint: "^2.5", repository: null },
        },
      }),
    );

    const applyRes = spawnSync(
      "php",
      [
        composerUpdatesSyncScript,
        `--docroot=${fx.docroot}`,
        "--action=apply-selective",
        `--manifest=${manifestPath}`,
      ],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${fx.binDir}:${process.env.PATH ?? ""}`,
          COMPOSER_LOG: fx.composerLog,
        },
      },
    );

    expect(applyRes.status).not.toBe(0);
    const out = JSON.parse(applyRes.stdout) as {
      success: boolean;
      code?: string;
      mutated?: boolean;
      host?: string;
    };
    expect(out.success).toBe(false);
    expect(out.code).toBe("COMPOSER_REPO_UNREACHABLE");
    expect(out.mutated).toBe(false);
    expect(out.host).toBe("packeton.nonexistent.invalid");
  });

  it("keeps core.package_name as roots/wordpress when composer.lock includes roots/wordpress-no-content", () => {
    const fx = makeBedrockFixture();
    createdRoots.push(fx.root);

    writeFileSync(
      join(fx.docroot, "..", "composer.lock"),
      JSON.stringify({
        "content-hash": "abc",
        packages: [
          {
            name: "roots/wordpress",
            version: "7.1.5",
            type: "metapackage",
          },
          {
            name: "roots/wordpress-core-installer",
            version: "3.0.0",
            type: "composer-plugin",
          },
          {
            name: "roots/wordpress-no-content",
            version: "7.1.5",
            type: "wordpress-core",
          },
        ],
        "packages-dev": [],
      }),
    );

    const cmpRes = spawnSync(
      "php",
      [updatesCompareScript, `--docroot=${fx.docroot}`],
      {
        encoding: "utf8",
        env: { ...process.env, PATH: `${fx.binDir}:${process.env.PATH ?? ""}` },
      },
    );

    expect(cmpRes.status).toBe(0);
    const out = JSON.parse(cmpRes.stdout) as {
      core: {
        package_name: string | null;
        management: string;
        locked_version: string | null;
      };
    };
    expect(out.core.package_name).toBe("roots/wordpress");
    expect(out.core.management).toBe("composer");
    expect(out.core.locked_version).toBe("7.1.5");
  });
});
