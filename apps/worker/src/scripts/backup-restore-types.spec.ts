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
});
