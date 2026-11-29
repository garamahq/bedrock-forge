#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, "../..");
const SSH_KEY_FILE = resolve(__dirname, "ssh-key/id_ed25519");

const CHECK_RESULTS = [];

function check(title, fn) {
  process.stdout.write(`Testing: ${title} ... `);
  try {
    const res = fn();
    console.log(`✅ OK${res ? " (" + res + ")" : ""}`);
    CHECK_RESULTS.push({ title, status: "passed", detail: res || "OK" });
    return true;
  } catch (err) {
    console.log(`❌ FAILED: ${err.message}`);
    CHECK_RESULTS.push({ title, status: "failed", error: err.message });
    return false;
  }
}

console.log("\n=======================================================");
console.log("🔍 Bedrock Forge — Local Simulation Verification Suite");
console.log("=======================================================\n");

// 1. Container Running & Health
check("Simulation target container is running", () => {
  const out = execSync("docker inspect -f '{{.State.Status}}' bedrock-forge-sim-target", { encoding: "utf8" }).trim();
  if (out !== "running") throw new Error(`Status is ${out}`);
  return out;
});

// 2. HTTP Endpoints on Host
check("Production WordPress HTTP response (port 58080)", () => {
  const out = execSync("curl -s -m 5 http://127.0.0.1:58080/", { encoding: "utf8" });
  if (!out.includes("Forge Simulation PROD")) throw new Error("Marker text missing from response");
  return "HTTP 200 with PROD marker";
});

check("Staging WordPress HTTP response (port 58081)", () => {
  const out = execSync("curl -s -m 5 http://127.0.0.1:58081/", { encoding: "utf8" });
  if (!out.includes("Forge Simulation STAGE")) throw new Error("Marker text missing from response");
  return "HTTP 200 with STAGE marker";
});

check("Bedrock WordPress HTTP response (port 58082)", () => {
  const out = execSync("curl -s -m 5 http://127.0.0.1:58082/", { encoding: "utf8" });
  if (!out.includes("Bedrock Simulation Site")) throw new Error("Marker text missing from response");
  return "HTTP 200 with Bedrock marker";
});

// 3. SSH Connectivity from Host
check("Host SSH access to sim-target (port 52222 with ed25519 key)", () => {
  const cmd = `ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o BatchMode=yes -o ConnectTimeout=5 -i "${SSH_KEY_FILE}" -p 52222 root@127.0.0.1 "echo ssh-connected-ok"`;
  const out = execSync(cmd, { encoding: "utf8" }).trim();
  if (!out.includes("ssh-connected-ok")) throw new Error(`Unexpected SSH output: ${out}`);
  return "SSH auth & execution verified";
});

// 4. MariaDB Databases on sim-target
check("MariaDB databases exist (wp_prod, wp_stage, wp_bedrock)", () => {
  const out = execSync(
    'docker exec bedrock-forge-sim-target mariadb -u forge_wp -pWpPass123! -e "SHOW DATABASES;"',
    { encoding: "utf8" }
  );
  if (!out.includes("wp_prod") || !out.includes("wp_stage") || !out.includes("wp_bedrock")) {
    throw new Error("One or more databases missing from MariaDB");
  }
  return "wp_prod, wp_stage, wp_bedrock present";
});

// 5. WP-CLI on sim-target
check("WP-CLI execution for WordPress Core", () => {
  const out = execSync("docker exec bedrock-forge-sim-target wp core version --path=/var/www/prod", { encoding: "utf8" }).trim();
  if (!out.includes("6.7.1")) throw new Error(`Unexpected WP version: ${out}`);
  return `WordPress v${out}`;
});

check("Bedrock environment structure detection", () => {
  const out = execSync('docker exec bedrock-forge-sim-target sh -c "test -f /var/www/bedrock/composer.json && test -f /var/www/bedrock/.env && echo ok"', { encoding: "utf8" }).trim();
  if (out !== "ok") throw new Error("Bedrock structure incomplete");
  return "composer.json & .env verified";
});

// 6. Docker Internal Network Connectivity (Forge Container -> Sim Target)
check("Bedrock Forge API container can resolve sim-target via Docker DNS", () => {
  const out = execSync("docker exec bedrock-forge-forge-1 getent hosts sim-target", { encoding: "utf8" }).trim();
  if (!out) throw new Error("sim-target host resolution returned empty");
  return out.split(/\s+/)[0];
});

check("Bedrock Forge API container can reach sim-target on port 22", () => {
  execSync("docker exec bedrock-forge-forge-1 nc -z sim-target 22", { encoding: "utf8" });
  return "Port 22 reachable inside bridge network";
});

// 7. Database records verification
check("Simulated entities present in PostgreSQL", () => {
  const out = execSync(
    `docker exec bedrock-forge-postgres-1 psql -U forge -d bedrock_forge -t -c "
      SELECT
        (SELECT COUNT(*) FROM servers WHERE name = 'Simulation VPS (Local)') || ',' ||
        (SELECT COUNT(*) FROM clients WHERE name = 'Simulation Client') || ',' ||
        (SELECT COUNT(*) FROM projects WHERE name = 'Demo Bedrock & WordPress') || ',' ||
        (SELECT COUNT(*) FROM environments WHERE url LIKE '%5808%');
    "`,
    { encoding: "utf8" }
  ).trim();
  const [servers, clients, projects, envs] = out.split(",").map((s) => parseInt(s.trim(), 10));
  if (servers < 1 || clients < 1 || projects < 1 || envs < 3) {
    throw new Error(`Incomplete seed data: servers=${servers}, clients=${clients}, projects=${projects}, envs=${envs}`);
  }
  return `${servers} server, ${clients} client, ${projects} project, ${envs} environments`;
});

// 8. End-to-End API SSH Connection Test
check("Bedrock Forge API test-connection execution via SSH pool", () => {
  // Find server ID
  const serverId = execSync(
    `docker exec bedrock-forge-postgres-1 psql -U forge -d bedrock_forge -t -c "SELECT id FROM servers WHERE name = 'Simulation VPS (Local)' LIMIT 1;"`,
    { encoding: "utf8" }
  ).trim();
  if (!serverId) throw new Error("Could not find Simulation VPS server ID");

  // Read JWT secret from .env
  const envContent = readFileSync(resolve(ROOT_DIR, ".env"), "utf8");
  const match = envContent.match(/^JWT_SECRET=(.*)$/m);
  if (!match) throw new Error("JWT_SECRET missing from .env");
  const secret = match[1].trim();

  // Generate Admin JWT Token
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    sub: 1,
    email: "m.belaid@lamah.com",
    roles: ["admin"],
    iat: now,
    exp: now + 3600,
  };
  const b64Url = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  const data = `${b64Url({ alg: "HS256", typ: "JWT" })}.${b64Url(payload)}`;
  const sig = execSync(
    `node -e 'const c = require("crypto"); process.stdout.write(c.createHmac("sha256", process.argv[1]).update(process.argv[2]).digest("base64url"))' "${secret}" "${data}"`,
    { encoding: "utf8" }
  ).trim();
  const token = `${data}.${sig}`;

  // Test server connection endpoint
  const res = execSync(
    `curl -s -X POST -H "Authorization: Bearer ${token}" http://127.0.0.1:3001/api/servers/${serverId}/test-connection`,
    { encoding: "utf8" }
  );

  const parsed = JSON.parse(res);
  if (!parsed.success) {
    throw new Error(`API test-connection reported failure: ${JSON.stringify(parsed)}`);
  }
  return `Success! CyberPanel version: ${parsed.cyberpanelVersion || "N/A"}`;
});

// 9. Remote DB Tables Inspection via API
check("Remote WordPress DB tables fetched via SSH through API", () => {
  const envContent = readFileSync(resolve(ROOT_DIR, ".env"), "utf8");
  const secret = envContent.match(/^JWT_SECRET=(.*)$/m)[1].trim();
  const now = Math.floor(Date.now() / 1000);
  const payload = { sub: 1, email: "m.belaid@lamah.com", roles: ["admin"], iat: now, exp: now + 3600 };
  const b64Url = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  const data = `${b64Url({ alg: "HS256", typ: "JWT" })}.${b64Url(payload)}`;
  const sig = execSync(
    `node -e 'const c = require("crypto"); process.stdout.write(c.createHmac("sha256", process.argv[1]).update(process.argv[2]).digest("base64url"))' "${secret}" "${data}"`,
    { encoding: "utf8" }
  ).trim();
  const token = `${data}.${sig}`;

  const res = execSync(
    `curl -s -H "Authorization: Bearer ${token}" http://127.0.0.1:3001/api/projects/1/environments/1/db-tables`,
    { encoding: "utf8" }
  );
  const tables = JSON.parse(res);
  if (!Array.isArray(tables) || !tables.includes("wp_posts") || !tables.includes("wp_options")) {
    throw new Error(`Unexpected db-tables response: ${res}`);
  }
  return `${tables.length} tables found (wp_posts, wp_options, etc.)`;
});

// 10. WordPress Users via Remote Script execution through API
check("Remote WordPress users listed via API script execution", () => {
  const envContent = readFileSync(resolve(ROOT_DIR, ".env"), "utf8");
  const secret = envContent.match(/^JWT_SECRET=(.*)$/m)[1].trim();
  const now = Math.floor(Date.now() / 1000);
  const payload = { sub: 1, email: "m.belaid@lamah.com", roles: ["admin"], iat: now, exp: now + 3600 };
  const b64Url = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  const data = `${b64Url({ alg: "HS256", typ: "JWT" })}.${b64Url(payload)}`;
  const sig = execSync(
    `node -e 'const c = require("crypto"); process.stdout.write(c.createHmac("sha256", process.argv[1]).update(process.argv[2]).digest("base64url"))' "${secret}" "${data}"`,
    { encoding: "utf8" }
  ).trim();
  const token = `${data}.${sig}`;

  const res = execSync(
    `curl -s -H "Authorization: Bearer ${token}" http://127.0.0.1:3001/api/projects/1/environments/1/wp-users`,
    { encoding: "utf8" }
  );
  const users = JSON.parse(res);
  if (!Array.isArray(users) || users.length === 0 || users[0].user_login !== "wpadmin") {
    throw new Error(`Unexpected wp-users response: ${res}`);
  }
  return `Found user '${users[0].user_login}' (${users[0].user_email})`;
});

// 11. WordPress PHP Environment Info via API
check("Remote PHP environment probed via API", () => {
  const envContent = readFileSync(resolve(ROOT_DIR, ".env"), "utf8");
  const secret = envContent.match(/^JWT_SECRET=(.*)$/m)[1].trim();
  const now = Math.floor(Date.now() / 1000);
  const payload = { sub: 1, email: "m.belaid@lamah.com", roles: ["admin"], iat: now, exp: now + 3600 };
  const b64Url = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  const data = `${b64Url({ alg: "HS256", typ: "JWT" })}.${b64Url(payload)}`;
  const sig = execSync(
    `node -e 'const c = require("crypto"); process.stdout.write(c.createHmac("sha256", process.argv[1]).update(process.argv[2]).digest("base64url"))' "${secret}" "${data}"`,
    { encoding: "utf8" }
  ).trim();
  const token = `${data}.${sig}`;

  const res = execSync(
    `curl -s -H "Authorization: Bearer ${token}" http://127.0.0.1:3001/api/environments/1/php-info`,
    { encoding: "utf8" }
  );
  const info = JSON.parse(res);
  if (!info.php_version) {
    throw new Error(`Unexpected php-info response: ${res}`);
  }
  return `PHP v${info.php_version}, memory_limit: ${info.memory_limit}`;
});

// 12. WordPress Maintenance Status via WP-CLI through API
check("WordPress maintenance status checked via WP-CLI API", () => {
  const envContent = readFileSync(resolve(ROOT_DIR, ".env"), "utf8");
  const secret = envContent.match(/^JWT_SECRET=(.*)$/m)[1].trim();
  const now = Math.floor(Date.now() / 1000);
  const payload = { sub: 1, email: "m.belaid@lamah.com", roles: ["admin"], iat: now, exp: now + 3600 };
  const b64Url = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  const data = `${b64Url({ alg: "HS256", typ: "JWT" })}.${b64Url(payload)}`;
  const sig = execSync(
    `node -e 'const c = require("crypto"); process.stdout.write(c.createHmac("sha256", process.argv[1]).update(process.argv[2]).digest("base64url"))' "${secret}" "${data}"`,
    { encoding: "utf8" }
  ).trim();
  const token = `${data}.${sig}`;

  const res = execSync(
    `curl -s -H "Authorization: Bearer ${token}" http://127.0.0.1:3001/api/environments/1/wp-actions/maintenance-status`,
    { encoding: "utf8" }
  );
  const status = JSON.parse(res);
  if (!status.success) {
    throw new Error(`Unexpected maintenance-status response: ${res}`);
  }
  return `Maintenance mode enabled: ${status.enabled}`;
});

// 13. Web Dashboard Check
check("Bedrock Forge Web UI is online (port 3002)", () => {
  const out = execSync("curl -s -m 5 http://127.0.0.1:3002/", { encoding: "utf8" });
  if (!out.includes("<html") && !out.includes("<!DOCTYPE") && !out.includes("<!doctype")) {
    throw new Error("Web UI did not return HTML content");
  }
  return "HTTP 200 Web Dashboard accessible";
});

console.log("\n=======================================================");
const failed = CHECK_RESULTS.filter((r) => r.status === "failed");
if (failed.length === 0) {
  console.log(`🎉 ALL ${CHECK_RESULTS.length} VERIFICATION CHECKS PASSED 100%!`);
  console.log("=======================================================\n");
  console.log("🌐 Access Points:");
  console.log("   • Bedrock Forge Dashboard: http://localhost:3002");
  console.log("   • Production Site:         http://localhost:58080");
  console.log("   • Staging Site:            http://localhost:58081");
  console.log("   • Bedrock Site:            http://localhost:58082");
  console.log("   • SSH Terminal:            ssh -i tools/sim/ssh-key/id_ed25519 -p 52222 root@127.0.0.1\n");
  process.exit(0);
} else {
  console.error(`⚠️ ${failed.length} of ${CHECK_RESULTS.length} checks failed!`);
  console.log("=======================================================\n");
  process.exit(1);
}
