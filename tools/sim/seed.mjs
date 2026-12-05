#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";
import crypto from "node:crypto";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, "../..");
const ENV_FILE = resolve(ROOT_DIR, ".env");
const SSH_KEY_FILE = resolve(__dirname, "ssh-key/id_ed25519");

function getEnvVar(name) {
  try {
    const content = readFileSync(ENV_FILE, "utf-8");
    const match = content.match(new RegExp(`^${name}=(.*)$`, "m"));
    return match ? match[1].trim() : process.env[name];
  } catch {
    return process.env[name];
  }
}

const hexKey = getEnvVar("ENCRYPTION_KEY");
if (!hexKey || hexKey.length !== 64) {
  console.error("❌ ENCRYPTION_KEY must be exactly 64 hex characters (32 bytes)");
  process.exit(1);
}
const key = Buffer.from(hexKey, "hex");

function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  const enc = Buffer.concat([cipher.update(text, "utf-8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, enc, tag]).toString("base64");
}

let sshPrivateKey;
try {
  sshPrivateKey = readFileSync(SSH_KEY_FILE, "utf-8");
} catch (err) {
  console.error(`❌ Could not read SSH private key from ${SSH_KEY_FILE}:`, err.message);
  process.exit(1);
}

const encSshKey = encrypt(sshPrivateKey);
const encDbHost = encrypt("127.0.0.1");
const encDbUser = encrypt("forge_wp");
const encDbPass = encrypt("WpPass123!");
const encDbProd = encrypt("wp_prod");
const encDbStage = encrypt("wp_stage");
const encDbBedrock = encrypt("wp_bedrock");

function sqlEscape(val) {
  if (val === null || val === undefined) return "NULL";
  return "'" + String(val).replace(/'/g, "''") + "'";
}

const sql = `
DO $$
DECLARE
  v_client_id BIGINT;
  v_server_id BIGINT;
  v_project_id BIGINT;
  v_prod_env_id BIGINT;
  v_stage_env_id BIGINT;
  v_bedrock_env_id BIGINT;
BEGIN
  -- 1. Client
  SELECT id INTO v_client_id FROM clients WHERE name = 'Simulation Client' LIMIT 1;
  IF v_client_id IS NULL THEN
    INSERT INTO clients (name, email, notes, created_at, updated_at)
    VALUES ('Simulation Client', 'sim-client@example.test', 'Client for local simulation & testing', NOW(), NOW())
    RETURNING id INTO v_client_id;
    RAISE NOTICE 'Created client id: %', v_client_id;
  ELSE
    RAISE NOTICE 'Using existing client id: %', v_client_id;
  END IF;

  -- 2. Server
  SELECT id INTO v_server_id FROM servers WHERE name = 'Simulation VPS (Local)' LIMIT 1;
  IF v_server_id IS NULL THEN
    INSERT INTO servers (name, ip_address, ssh_port, ssh_user, ssh_private_key_encrypted, provider, status, created_at, updated_at)
    VALUES (
      'Simulation VPS (Local)',
      'sim-target',
      22,
      'root',
      ${sqlEscape(encSshKey)},
      'docker-sim',
      'online',
      NOW(),
      NOW()
    )
    RETURNING id INTO v_server_id;
    RAISE NOTICE 'Created server id: %', v_server_id;
  ELSE
    UPDATE servers
    SET ip_address = 'sim-target',
        ssh_port = 22,
        ssh_user = 'root',
        ssh_private_key_encrypted = ${sqlEscape(encSshKey)},
        host_key_fingerprint = NULL,
        status = 'online',
        updated_at = NOW()
    WHERE id = v_server_id;
    RAISE NOTICE 'Updated existing server id: %', v_server_id;
  END IF;

  -- 3. Project
  SELECT id INTO v_project_id FROM projects WHERE name = 'Demo Bedrock & WordPress' LIMIT 1;
  IF v_project_id IS NULL THEN
    INSERT INTO projects (name, client_id, status, notes, created_at, updated_at)
    VALUES (
      'Demo Bedrock & WordPress',
      v_client_id,
      'active',
      'Local simulation environment with Production, Staging, and Roots Bedrock WordPress instances',
      NOW(),
      NOW()
    )
    RETURNING id INTO v_project_id;
    RAISE NOTICE 'Created project id: %', v_project_id;
  ELSE
    RAISE NOTICE 'Using existing project id: %', v_project_id;
  END IF;

  -- 4. Environments
  -- 4.1 Production Environment
  SELECT id INTO v_prod_env_id FROM environments WHERE project_id = v_project_id AND type = 'production' LIMIT 1;
  IF v_prod_env_id IS NULL THEN
    INSERT INTO environments (project_id, server_id, type, url, root_path, is_baseline, is_multisite, created_at, updated_at)
    VALUES (
      v_project_id,
      v_server_id,
      'production',
      'http://127.0.0.1:58080',
      '/var/www/prod',
      true,
      false,
      NOW(),
      NOW()
    )
    RETURNING id INTO v_prod_env_id;
    RAISE NOTICE 'Created production environment id: %', v_prod_env_id;
  ELSE
    UPDATE environments
    SET server_id = v_server_id,
        url = 'http://127.0.0.1:58080',
        root_path = '/var/www/prod',
        updated_at = NOW()
    WHERE id = v_prod_env_id;
    RAISE NOTICE 'Updated production environment id: %', v_prod_env_id;
  END IF;

  -- Credentials for Production
  INSERT INTO wp_db_credentials (environment_id, db_name_encrypted, db_user_encrypted, db_password_encrypted, db_host_encrypted, created_at, updated_at)
  VALUES (
    v_prod_env_id,
    ${sqlEscape(encDbProd)},
    ${sqlEscape(encDbUser)},
    ${sqlEscape(encDbPass)},
    ${sqlEscape(encDbHost)},
    NOW(),
    NOW()
  )
  ON CONFLICT (environment_id) DO UPDATE
  SET db_name_encrypted = EXCLUDED.db_name_encrypted,
      db_user_encrypted = EXCLUDED.db_user_encrypted,
      db_password_encrypted = EXCLUDED.db_password_encrypted,
      db_host_encrypted = EXCLUDED.db_host_encrypted,
      updated_at = NOW();

  -- 4.2 Staging Environment
  SELECT id INTO v_stage_env_id FROM environments WHERE project_id = v_project_id AND type = 'staging' LIMIT 1;
  IF v_stage_env_id IS NULL THEN
    INSERT INTO environments (project_id, server_id, type, url, root_path, is_baseline, is_multisite, created_at, updated_at)
    VALUES (
      v_project_id,
      v_server_id,
      'staging',
      'http://127.0.0.1:58081',
      '/var/www/stage',
      false,
      false,
      NOW(),
      NOW()
    )
    RETURNING id INTO v_stage_env_id;
    RAISE NOTICE 'Created staging environment id: %', v_stage_env_id;
  ELSE
    UPDATE environments
    SET server_id = v_server_id,
        url = 'http://127.0.0.1:58081',
        root_path = '/var/www/stage',
        updated_at = NOW()
    WHERE id = v_stage_env_id;
    RAISE NOTICE 'Updated staging environment id: %', v_stage_env_id;
  END IF;

  -- Credentials for Staging
  INSERT INTO wp_db_credentials (environment_id, db_name_encrypted, db_user_encrypted, db_password_encrypted, db_host_encrypted, created_at, updated_at)
  VALUES (
    v_stage_env_id,
    ${sqlEscape(encDbStage)},
    ${sqlEscape(encDbUser)},
    ${sqlEscape(encDbPass)},
    ${sqlEscape(encDbHost)},
    NOW(),
    NOW()
  )
  ON CONFLICT (environment_id) DO UPDATE
  SET db_name_encrypted = EXCLUDED.db_name_encrypted,
      db_user_encrypted = EXCLUDED.db_user_encrypted,
      db_password_encrypted = EXCLUDED.db_password_encrypted,
      db_host_encrypted = EXCLUDED.db_host_encrypted,
      updated_at = NOW();

  -- 4.3 Bedrock Environment
  SELECT id INTO v_bedrock_env_id FROM environments WHERE project_id = v_project_id AND type = 'bedrock' LIMIT 1;
  IF v_bedrock_env_id IS NULL THEN
    INSERT INTO environments (project_id, server_id, type, url, root_path, is_baseline, is_multisite, created_at, updated_at)
    VALUES (
      v_project_id,
      v_server_id,
      'bedrock',
      'http://127.0.0.1:58082',
      '/var/www/bedrock/web',
      false,
      false,
      NOW(),
      NOW()
    )
    RETURNING id INTO v_bedrock_env_id;
    RAISE NOTICE 'Created bedrock environment id: %', v_bedrock_env_id;
  ELSE
    UPDATE environments
    SET server_id = v_server_id,
        url = 'http://127.0.0.1:58082',
        root_path = '/var/www/bedrock/web',
        updated_at = NOW()
    WHERE id = v_bedrock_env_id;
    RAISE NOTICE 'Updated bedrock environment id: %', v_bedrock_env_id;
  END IF;

  -- Credentials for Bedrock
  INSERT INTO wp_db_credentials (environment_id, db_name_encrypted, db_user_encrypted, db_password_encrypted, db_host_encrypted, created_at, updated_at)
  VALUES (
    v_bedrock_env_id,
    ${sqlEscape(encDbBedrock)},
    ${sqlEscape(encDbUser)},
    ${sqlEscape(encDbPass)},
    ${sqlEscape(encDbHost)},
    NOW(),
    NOW()
  )
  ON CONFLICT (environment_id) DO UPDATE
  SET db_name_encrypted = EXCLUDED.db_name_encrypted,
      db_user_encrypted = EXCLUDED.db_user_encrypted,
      db_password_encrypted = EXCLUDED.db_password_encrypted,
      db_host_encrypted = EXCLUDED.db_host_encrypted,
      updated_at = NOW();

END $$;
`;

try {
  console.log("🌱 Seeding simulation data into Bedrock Forge database...");
  execSync(`docker exec -i bedrock-forge-postgres-1 psql -U forge -d bedrock_forge`, {
    input: sql,
    stdio: ["pipe", "inherit", "inherit"],
  });
  console.log("\n✅ Simulation environment successfully seeded in Bedrock Forge!");
  console.log("   • Server:       Simulation VPS (Local) -> sim-target:22");
  console.log("   • Client:       Simulation Client");
  console.log("   • Project:      Demo Bedrock & WordPress");
  console.log("   • Production:   http://127.0.0.1:58080 (/var/www/prod)");
  console.log("   • Staging:      http://127.0.0.1:58081 (/var/www/stage)");
  console.log("   • Bedrock:      http://127.0.0.1:58082 (/var/www/bedrock/web)");
} catch (err) {
  console.error("❌ Failed to execute seed SQL in postgres container:", err.message);
  process.exit(1);
}
