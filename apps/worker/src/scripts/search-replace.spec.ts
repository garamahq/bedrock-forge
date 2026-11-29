import { readFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const SCRIPT_PATH = join(__dirname, "../../scripts/search-replace.php");

function isPhpCliAvailable(): boolean {
  try {
    execFileSync("php", ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

describe("search-replace.php contract (#60, #64)", () => {
  const phpSource = readFileSync(SCRIPT_PATH, "utf8");

  it("never casts objects through (object) (array) into stdClass and uses serialized stream rewriting (#64)", () => {
    expect(phpSource).not.toContain("return (object) sr_deep_replace((array)");
    expect(phpSource).toContain("sr_rewrite_serialized");
    expect(phpSource).toContain("allowed_classes");
    expect(phpSource).toContain("skipped_serialized");
  });

  it("checks keyless UPDATE outcomes and exits non-zero whenever errors exist (#60)", () => {
    expect(phpSource).toContain("exit(!empty($errors) ? 1 : 0)");
    expect(phpSource).toContain("ROW_COUNT()");
    // Must not unconditionally return exit(0) after errors
    expect(phpSource).not.toMatch(/exit\(\s*0\s*\)\s*;?\s*$/);
  });

  if (isPhpCliAvailable()) {
    it("preserves custom PHP class names, private visibility, and recalculated byte lengths under real PHP CLI (#64)", () => {
      const code = `
        define('SEARCH_REPLACE_LIB_ONLY', true);
        require ${JSON.stringify(SCRIPT_PATH)};
        class Plugin_Custom_Cfg {
          public string $url;
          private string $priv;
          protected array $prot;

          public function __construct(string $url) {
            $this->url = $url;
            $this->priv = $url . '/path';
            $this->prot = [$url . '/one'];
          }
        }

        $before = 'https://old.test';
        $after = 'https://longer-new-domain.test';
        $payload = serialize(new Plugin_Custom_Cfg($before));
        [$out, $changed, $skipped] = sr_replace_value($payload, $before, $after);
        $expected = serialize(new Plugin_Custom_Cfg($after));
        echo json_encode(['out' => $out, 'expected' => $expected, 'changed' => $changed, 'skipped' => $skipped]);
      `;
      const raw = execFileSync("php", ["-r", code], { encoding: "utf8" });
      const { out, expected, changed, skipped } = JSON.parse(raw) as {
        out: string;
        expected: string;
        changed: boolean;
        skipped: number;
      };
      expect(changed).toBe(true);
      expect(skipped).toBe(0);
      expect(out).toBe(expected);
    });
  }
});
