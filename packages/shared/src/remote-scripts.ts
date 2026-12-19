import { existsSync } from "fs";
import { join, resolve } from "path";

/**
 * Resolves the directory containing shared PHP helper scripts pushed to remote
 * servers over SSH. Supports decoupled container runtime (`/app/scripts` or
 * `SCRIPTS_PATH`) as well as monorepo dev/dist layouts.
 */
export function resolveRemoteScriptsDir(callerDir?: string): string {
  const candidates: string[] = [];

  if (process.env.SCRIPTS_PATH) {
    candidates.push(resolve(process.env.SCRIPTS_PATH));
  }

  candidates.push(resolve("/app/scripts"));
  candidates.push(resolve(process.cwd(), "scripts"));
  candidates.push(resolve(process.cwd(), "apps/worker/scripts"));
  candidates.push(resolve(process.cwd(), "../worker/scripts"));

  if (callerDir) {
    candidates.push(resolve(callerDir, "../../scripts"));
    candidates.push(resolve(callerDir, "../../../../worker/scripts"));
    candidates.push(resolve(callerDir, "../../../../../apps/worker/scripts"));
  }

  for (const dir of candidates) {
    if (existsSync(dir)) {
      return dir;
    }
  }

  throw new Error(
    `Could not locate remote scripts directory. Checked: ${candidates.join(", ")}`,
  );
}

/**
 * Resolves the full path to a specific remote helper script file.
 */
export function resolveRemoteScriptPath(
  scriptName: string,
  callerDir?: string,
): string {
  const dir = resolveRemoteScriptsDir(callerDir);
  const fullPath = join(dir, scriptName);
  if (!existsSync(fullPath)) {
    throw new Error(`Remote script not found: ${fullPath}`);
  }
  return fullPath;
}
