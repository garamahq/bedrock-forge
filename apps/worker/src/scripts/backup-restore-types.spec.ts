import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const script = resolve(__dirname, "../../scripts/backup.php");

const hasPhp = (() => {
  try {
    const res = spawnSync("php", ["-v"]);
    return res.status === 0;
  } catch {
    return false;
  }
})();

const suite = hasPhp ? describe : describe.skip;

suite("backup.php restore types with real PHP and tar", () => {
  let root: string;
  let site: string;
  let fixtures: string;
  let archive: string;
  let bin: string;
  let importLog: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "forge-restore-types-"));
    site = join(root, "site");
    fixtures = join(root, "fixtures");
    bin = join(root, "bin");
    archive = join(root, "backup.tar.gz");
    importLog = join(root, "import.sql");
    mkdirSync(site);
    mkdirSync(fixtures);
    mkdirSync(bin);
    writeFileSync(join(site, "keep.txt"), "current-site");
    writeFileSync(join(fixtures, "forge_db_fixture.sql"), "SELECT 'restored';");
    writeFileSync(join(root, "mysql.cnf"), "[client]\nuser=fixture\npassword=test!password#123\nhost=localhost\ndatabase=fixture_db\n");
    writeFileSync(join(bin, "mysql"), '#!/bin/sh\ncat > "$FORGE_TEST_IMPORT_LOG"\n');
    chmodSync(join(bin, "mysql"), 0o755);
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function restore(type: string) {
    return spawnSync("php", [
      script, "--restore", "--type=" + type, "--file=" + archive,
      "--docroot=" + site, "--mycnf=" + join(root, "mysql.cnf"),
    ], {
      env: { ...process.env, PATH: bin + ":" + process.env.PATH, FORGE_TEST_IMPORT_LOG: importLog },
      encoding: "utf8",
    });
  }

  it("imports a DB-only archive while preserving files and special characters in credentials", () => {
    execFileSync("tar", ["-czf", archive, "-C", fixtures, "forge_db_fixture.sql"]);
    const result = restore("db_only");
    expect(result.status).toBe(0);
    expect(readFileSync(join(site, "keep.txt"), "utf8")).toBe("current-site");
    expect(readFileSync(importLog, "utf8")).toBe("SELECT 'restored';");
    expect(JSON.parse(result.stdout)).toMatchObject({ status: "restored", db_imported: true });
    expect(existsSync(join(root, "forge_db_fixture.sql"))).toBe(false);
  });

  it("replaces files from files-only backups without importing a database", () => {
    mkdirSync(join(fixtures, "site"));
    writeFileSync(join(fixtures, "site", "restored.txt"), "archived-file");
    execFileSync("tar", ["-czf", archive, "-C", fixtures, "site"]);
    const result = restore("files_only");
    expect(result.status).toBe(0);
    expect(existsSync(join(site, "keep.txt"))).toBe(false);
    expect(readFileSync(join(site, "restored.txt"), "utf8")).toBe("archived-file");
    expect(existsSync(importLog)).toBe(false);
    expect(JSON.parse(result.stdout).db_imported).toBe(false);
  });

  it("rejects full backups without a DB dump before deleting the site", () => {
    mkdirSync(join(fixtures, "site"));
    execFileSync("tar", ["-czf", archive, "-C", fixtures, "site"]);
    const result = restore("full");
    expect(result.status).not.toBe(0);
    expect(readFileSync(join(site, "keep.txt"), "utf8")).toBe("current-site");
    expect(existsSync(importLog)).toBe(false);
  });

  it("rejects unreadable archives before deleting the site", () => {
    writeFileSync(archive, "not an archive");
    const result = restore("full");
    expect(result.status).not.toBe(0);
    expect(readFileSync(join(site, "keep.txt"), "utf8")).toBe("current-site");
  });

  it("restores across different source and target directory names without touching siblings (#13)", () => {
    const prodDir = join(fixtures, "prod");
    const siblingDir = join(root, "prod");
    mkdirSync(prodDir);
    mkdirSync(siblingDir);
    writeFileSync(join(siblingDir, "sibling.txt"), "do-not-touch");
    writeFileSync(join(prodDir, "app.txt"), "from-prod");
    execFileSync("tar", ["-czf", archive, "-C", fixtures, "prod"]);

    const stageDir = join(root, "stage");
    mkdirSync(stageDir);
    writeFileSync(join(stageDir, "old.txt"), "old-stage");

    const res = spawnSync(
      "php",
      [script, "--restore", "--type=files_only", "--file=" + archive, "--docroot=" + stageDir],
      { encoding: "utf8" },
    );
    expect(res.status).toBe(0);
    expect(readFileSync(join(stageDir, "app.txt"), "utf8")).toBe("from-prod");
    expect(existsSync(join(stageDir, "old.txt"))).toBe(false);
    expect(readFileSync(join(siblingDir, "sibling.txt"), "utf8")).toBe("do-not-touch");
  });

  it("preserves live site if archive extraction fails on truncated gzip (#14)", () => {
    mkdirSync(join(fixtures, "site"));
    writeFileSync(join(fixtures, "site", "good.txt"), "a".repeat(20_000));
    execFileSync("tar", ["-czf", archive, "-C", fixtures, "site"]);
    const fullBytes = readFileSync(archive);
    writeFileSync(archive, fullBytes.subarray(0, Math.max(10, Math.floor(fullBytes.length / 2))));

    const res = restore("files_only");
    expect(res.status).not.toBe(0);
    expect(readFileSync(join(site, "keep.txt"), "utf8")).toBe("current-site");
  });

  it("rejects archives containing symlinks that escape the site root (#65)", () => {
    const srcSite = join(fixtures, "site");
    mkdirSync(srcSite);
    writeFileSync(join(srcSite, "index.php"), "<?php echo 1;");
    execFileSync("ln", ["-s", "/etc/passwd", join(srcSite, "leak")]);
    execFileSync("tar", ["-czf", archive, "-C", fixtures, "site"]);

    const res = restore("files_only");
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain("symlink escaping site root");
    expect(readFileSync(join(site, "keep.txt"), "utf8")).toBe("current-site");
  });

  it("aborts cross-environment DB restore when target credentials are missing (#16)", () => {
    const srcSite = join(fixtures, "prod");
    mkdirSync(srcSite);
    writeFileSync(join(srcSite, "wp-config.php"), "<?php\ndefine('DB_NAME','prod_db');\ndefine('DB_USER','u');\ndefine('DB_PASSWORD','p');\ndefine('DB_HOST','localhost');\n");
    execFileSync("tar", ["-czf", archive, "-C", fixtures, "prod", "-C", fixtures, "forge_db_fixture.sql"]);

    const res = spawnSync(
      "php",
      [script, "--restore", "--cross-env", "--type=full", "--file=" + archive, "--docroot=" + site],
      { env: { ...process.env, PATH: bin + ":" + process.env.PATH, FORGE_TEST_IMPORT_LOG: importLog }, encoding: "utf8" },
    );
    expect(res.status).not.toBe(0);
    expect(existsSync(importLog)).toBe(false);
    expect(readFileSync(join(site, "keep.txt"), "utf8")).toBe("current-site");
  });

  it("rewrites .env and wp-config.php safely with $1 and single quotes (#22) and preserves +x (#44)", () => {
    const srcSite = join(fixtures, "prod");
    mkdirSync(join(srcSite, "bin"), { recursive: true });
    writeFileSync(join(srcSite, "bin", "tool"), "#!/bin/sh\necho ok\n");
    chmodSync(join(srcSite, "bin", "tool"), 0o755);
    writeFileSync(join(srcSite, ".env"), "DB_NAME='old'\nDB_USER='old'\nDB_PASSWORD='old'\nDB_HOST='localhost'\n");
    writeFileSync(join(srcSite, "wp-config.php"), "<?php\ndefine('DB_NAME', 'old');\ndefine('DB_USER', 'old');\ndefine('DB_PASSWORD', 'old');\ndefine('DB_HOST', 'localhost');\n");
    execFileSync("tar", ["-czf", archive, "-C", fixtures, "prod"]);

    const specialPass = "p$1a's\\w#rd";
    const res = spawnSync(
      "php",
      [
        script,
        "--restore",
        "--cross-env",
        "--type=files_only",
        "--file=" + archive,
        "--docroot=" + site,
        "--db-name=tgt_db",
        "--db-user=tgt_u",
        "--db-host=127.0.0.1:3307",
      ],
      {
        env: { ...process.env, FORGE_DB_PASS: specialPass },
        encoding: "utf8",
      },
    );
    expect(res.status).toBe(0);
    const envContent = readFileSync(join(site, ".env"), "utf8");
    expect(envContent).toContain("DB_NAME='tgt_db'");
    expect(envContent).toContain("DB_HOST='127.0.0.1:3307'");
    expect(envContent).toContain("$1");
    const toolStat = require("node:fs").statSync(join(site, "bin", "tool"));
    expect(toolStat.mode & 0o111).not.toBe(0);
  });

  it("preserves plugin and theme cache/ PHP source directories while excluding runtime caches (#137)", () => {
    const pluginCachePhp = join(site, "wp-content/plugins/polylang/src/integrations/cache/load.php");
    const themeCachePhp = join(site, "wp-content/themes/Divi/core/components/cache/manager.php");
    const nestedAppCachePhp = join(site, "wp-content/plugins/custom-app/app/cache/bootstrap.php");
    const bedrockPluginCachePhp = join(site, "web/app/plugins/litespeed-cache/tpl/cache/entry.php");
    const runtimeWpCache = join(site, "wp-content/cache/page/index.html");
    const runtimeUploadsCache = join(site, "wp-content/uploads/cache/style.css");
    const runtimeBedrockCache = join(site, "web/app/cache/object.bin");

    for (const filePath of [
      pluginCachePhp,
      themeCachePhp,
      nestedAppCachePhp,
      bedrockPluginCachePhp,
      runtimeWpCache,
      runtimeUploadsCache,
      runtimeBedrockCache,
    ]) {
      mkdirSync(join(filePath, ".."), { recursive: true });
      writeFileSync(filePath, "<?php // fixture");
    }

    const res = spawnSync(
      "php",
      [script, "--docroot=" + site, "--type=files_only", "--output=" + archive],
      { encoding: "utf8" },
    );
    expect(res.status).toBe(0);

    const entries = execFileSync("tar", ["-tzf", archive], { encoding: "utf8" })
      .split(/\r?\n/)
      .filter(Boolean);

    expect(entries).toContain("site/wp-content/plugins/polylang/src/integrations/cache/load.php");
    expect(entries).toContain("site/wp-content/themes/Divi/core/components/cache/manager.php");
    expect(entries).toContain("site/wp-content/plugins/custom-app/app/cache/bootstrap.php");
    expect(entries).toContain("site/web/app/plugins/litespeed-cache/tpl/cache/entry.php");
    expect(entries).not.toContain("site/wp-content/cache/page/index.html");
    expect(entries).not.toContain("site/wp-content/uploads/cache/style.css");
    expect(entries).not.toContain("site/web/app/cache/object.bin");
  });

  it("excludes Bedrock web/app/cache/* when docroot points directly to .../web (#137)", () => {
    const bedrockRoot = join(root, "bedrock-site");
    const webDocroot = join(bedrockRoot, "web");
    const pluginCachePhp = join(webDocroot, "app/plugins/polylang/integrations/cache/load.php");
    const runtimeCache = join(webDocroot, "app/cache/page.html");

    mkdirSync(join(pluginCachePhp, ".."), { recursive: true });
    mkdirSync(join(runtimeCache, ".."), { recursive: true });
    writeFileSync(pluginCachePhp, "<?php // keep");
    writeFileSync(runtimeCache, "cached html");

    const res = spawnSync(
      "php",
      [script, "--docroot=" + webDocroot, "--type=files_only", "--output=" + archive],
      { encoding: "utf8" },
    );
    expect(res.status).toBe(0);

    const entries = execFileSync("tar", ["-tzf", archive], { encoding: "utf8" })
      .split(/\r?\n/)
      .filter(Boolean);

    expect(entries).toContain("web/app/plugins/polylang/integrations/cache/load.php");
    expect(entries).not.toContain("web/app/cache/page.html");
  });

  it("classifyTarWarnings treats plugin/theme cache/ changes as critical and runtime cache changes as benign (#137)", () => {
    const phpSource = readFileSync(script, "utf8");
    const fnMatch = phpSource.match(/function classifyTarWarnings\(array \$tarLines\): array \{[\s\S]*?\n\}/);
    expect(fnMatch).toBeTruthy();

    const evalPhp = `${fnMatch![0]}
      echo json_encode(classifyTarWarnings([
        'tar: site/wp-content/plugins/polylang/src/integrations/cache/load.php: file changed as we read it',
        'tar: site/wp-content/cache/page/1.html: file changed as we read it',
        'tar: web/app/cache/opcache.bin: File removed before we read it'
      ]));`;
    const out = execFileSync("php", ["-r", evalPhp], { encoding: "utf8" });
    const parsed = JSON.parse(out);
    expect(parsed.critical_files).toEqual([
      "site/wp-content/plugins/polylang/src/integrations/cache/load.php",
    ]);
    expect(parsed.benign_files).toEqual([
      "site/wp-content/cache/page/1.html",
      "web/app/cache/opcache.bin",
    ]);
  });

  it("emits actionable guidance mentioning files_only when full/incremental backup has no WP DB credentials (#142)", () => {
    const bareSite = join(root, "bare-site");
    mkdirSync(bareSite);
    writeFileSync(join(bareSite, "index.html"), "<h1>Static</h1>");

    const res = spawnSync(
      "php",
      [script, "--docroot=" + bareSite, "--type=full", "--output=" + archive],
      { encoding: "utf8" },
    );

    expect(res.status).toBe(1);
    expect(res.stderr).toContain("Missing or empty credential 'DB_NAME'");
    expect(res.stderr).toContain("files_only");
  });
});
