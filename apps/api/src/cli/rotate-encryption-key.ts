import "dotenv/config";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "@prisma/client";
import { EnvelopeEncryption } from "@bedrock-forge/shared/encryption";

export interface CliOptions {
  dryRun: boolean;
}

export interface RotationSummary {
  dryRun: boolean;
  targetKeyId: string;
  updatedCount: number;
  verifiedCount: number;
}

export function parseArgs(argv: string[]): CliOptions {
  return {
    dryRun: argv.includes("--dry-run"),
  };
}

export function rotateField(
  enc: EnvelopeEncryption,
  primaryOnlyEnc: EnvelopeEncryption,
  value: string | null | undefined,
  label: string,
  treatPlaintextHexAsSecret = false,
): { changed: boolean; verified: boolean; nextValue?: string } {
  if (!value) return { changed: false, verified: false };

  if (treatPlaintextHexAsSecret && /^[0-9a-f]{48}$/i.test(value)) {
    const nextValue = enc.encrypt(value);
    if (primaryOnlyEnc.decrypt(nextValue) !== value) {
      throw new Error(`Post-encryption verification failed for ${label}`);
    }
    return { changed: true, verified: true, nextValue };
  }

  // Always decrypt first so --dry-run proves every stored ciphertext is readable
  const plaintext = enc.decrypt(value);

  if (!enc.needsReencryption(value)) {
    if (primaryOnlyEnc.decrypt(value) !== plaintext) {
      throw new Error(`Primary-key verification failed for ${label}`);
    }
    return { changed: false, verified: true };
  }

  const nextValue = enc.encrypt(plaintext);
  if (primaryOnlyEnc.decrypt(nextValue) !== plaintext) {
    throw new Error(`Post-rotation verification failed for ${label}`);
  }
  return { changed: true, verified: true, nextValue };
}

export function rotateCyberpanelField(
  enc: EnvelopeEncryption,
  primaryOnlyEnc: EnvelopeEncryption,
  value: Prisma.JsonValue | null | undefined,
  label: string,
): { changed: boolean; verified: boolean; nextValue?: string } {
  if (value === null || value === undefined) {
    return { changed: false, verified: false };
  }
  if (typeof value === "string") {
    if (!value.trim()) return { changed: false, verified: false };
    return rotateField(enc, primaryOnlyEnc, value, label);
  }
  if (typeof value === "object") {
    const serialized = JSON.stringify(value);
    const nextValue = enc.encrypt(serialized);
    if (primaryOnlyEnc.decrypt(nextValue) !== serialized) {
      throw new Error(`Post-encryption verification failed for ${label}`);
    }
    return { changed: true, verified: true, nextValue };
  }
  return { changed: false, verified: false };
}

export const ENCRYPTED_APP_SETTINGS = [
  "global_ssh_private_key",
  "rclone_gdrive_config",
  "GITHUB_API_TOKEN",
  "cloudflare_api_token",
  "pagespeed_api_key",
  // Legacy / auxiliary encrypted setting keys
  "gdrive_credentials",
  "rclone_config",
  "openai_api_key",
  "github_token",
  "anthropic_api_key",
  "gemini_api_key",
] as const;

export type RotationPrismaClient = Pick<
  PrismaClient,
  | "server"
  | "wpDbCredentials"
  | "environment"
  | "notificationChannel"
  | "user"
  | "appSetting"
>;

export async function runKeyRotation(
  prisma: RotationPrismaClient,
  enc: EnvelopeEncryption,
  primaryOnlyEnc: EnvelopeEncryption,
  options: CliOptions,
): Promise<RotationSummary> {
  const { dryRun } = options;
  let updatedCount = 0;
  let verifiedCount = 0;

  // 1. Servers (ssh_private_key_encrypted + cyberpanel_login)
  const servers = await prisma.server.findMany({
    select: {
      id: true,
      ssh_private_key_encrypted: true,
      cyberpanel_login: true,
    },
  });
  for (const s of servers) {
    const k1 = rotateField(
      enc,
      primaryOnlyEnc,
      s.ssh_private_key_encrypted,
      `server#${s.id}.ssh_private_key_encrypted`,
    );
    const cp = rotateCyberpanelField(
      enc,
      primaryOnlyEnc,
      s.cyberpanel_login,
      `server#${s.id}.cyberpanel_login`,
    );
    if (k1.verified) verifiedCount++;
    if (cp.verified) verifiedCount++;

    if (k1.changed || cp.changed) {
      updatedCount++;
      if (!dryRun) {
        await prisma.server.update({
          where: { id: s.id },
          data: {
            ...(k1.changed ? { ssh_private_key_encrypted: k1.nextValue } : {}),
            ...(cp.changed ? { cyberpanel_login: cp.nextValue } : {}),
          },
        });
      }
    }
  }

  // 2. WpDbCredentials
  const creds = await prisma.wpDbCredentials.findMany({
    select: {
      id: true,
      db_name_encrypted: true,
      db_user_encrypted: true,
      db_password_encrypted: true,
      db_host_encrypted: true,
    },
  });
  for (const c of creds) {
    const d1 = rotateField(
      enc,
      primaryOnlyEnc,
      c.db_name_encrypted,
      `wpDbCredentials#${c.id}.db_name_encrypted`,
    );
    const d2 = rotateField(
      enc,
      primaryOnlyEnc,
      c.db_user_encrypted,
      `wpDbCredentials#${c.id}.db_user_encrypted`,
    );
    const d3 = rotateField(
      enc,
      primaryOnlyEnc,
      c.db_password_encrypted,
      `wpDbCredentials#${c.id}.db_password_encrypted`,
    );
    const d4 = rotateField(
      enc,
      primaryOnlyEnc,
      c.db_host_encrypted,
      `wpDbCredentials#${c.id}.db_host_encrypted`,
    );
    for (const d of [d1, d2, d3, d4]) {
      if (d.verified) verifiedCount++;
    }
    if (d1.changed || d2.changed || d3.changed || d4.changed) {
      updatedCount++;
      if (!dryRun) {
        await prisma.wpDbCredentials.update({
          where: { id: c.id },
          data: {
            ...(d1.changed ? { db_name_encrypted: d1.nextValue } : {}),
            ...(d2.changed ? { db_user_encrypted: d2.nextValue } : {}),
            ...(d3.changed ? { db_password_encrypted: d3.nextValue } : {}),
            ...(d4.changed ? { db_host_encrypted: d4.nextValue } : {}),
          },
        });
      }
    }
  }

  // 3. Environments (deploy_webhook_token)
  const envs = await prisma.environment.findMany({
    where: { deploy_webhook_token: { not: null } },
    select: { id: true, deploy_webhook_token: true },
  });
  for (const e of envs) {
    const tok = rotateField(
      enc,
      primaryOnlyEnc,
      e.deploy_webhook_token,
      `environment#${e.id}.deploy_webhook_token`,
      true,
    );
    if (tok.verified) verifiedCount++;
    if (tok.changed) {
      updatedCount++;
      if (!dryRun) {
        await prisma.environment.update({
          where: { id: e.id },
          data: { deploy_webhook_token: tok.nextValue },
        });
      }
    }
  }

  // 4. NotificationChannels
  const channels = await prisma.notificationChannel.findMany({
    select: {
      id: true,
      slack_bot_token_enc: true,
      google_chat_webhook_url_enc: true,
      webhook_url_enc: true,
      webhook_secret_enc: true,
    },
  });
  for (const ch of channels) {
    const c1 = rotateField(
      enc,
      primaryOnlyEnc,
      ch.slack_bot_token_enc,
      `notificationChannel#${ch.id}.slack_bot_token_enc`,
    );
    const c2 = rotateField(
      enc,
      primaryOnlyEnc,
      ch.google_chat_webhook_url_enc,
      `notificationChannel#${ch.id}.google_chat_webhook_url_enc`,
    );
    const c3 = rotateField(
      enc,
      primaryOnlyEnc,
      ch.webhook_url_enc,
      `notificationChannel#${ch.id}.webhook_url_enc`,
    );
    const c4 = rotateField(
      enc,
      primaryOnlyEnc,
      ch.webhook_secret_enc,
      `notificationChannel#${ch.id}.webhook_secret_enc`,
    );
    for (const c of [c1, c2, c3, c4]) {
      if (c.verified) verifiedCount++;
    }
    if (c1.changed || c2.changed || c3.changed || c4.changed) {
      updatedCount++;
      if (!dryRun) {
        await prisma.notificationChannel.update({
          where: { id: ch.id },
          data: {
            ...(c1.changed ? { slack_bot_token_enc: c1.nextValue } : {}),
            ...(c2.changed
              ? { google_chat_webhook_url_enc: c2.nextValue }
              : {}),
            ...(c3.changed ? { webhook_url_enc: c3.nextValue } : {}),
            ...(c4.changed ? { webhook_secret_enc: c4.nextValue } : {}),
          },
        });
      }
    }
  }

  // 5. Users (totp_secret_encrypted for MFA/2FA)
  const users = await prisma.user.findMany({
    where: { totp_secret_encrypted: { not: null } },
    select: { id: true, totp_secret_encrypted: true },
  });
  for (const u of users) {
    const totp = rotateField(
      enc,
      primaryOnlyEnc,
      u.totp_secret_encrypted,
      `user#${u.id}.totp_secret_encrypted`,
    );
    if (totp.verified) verifiedCount++;
    if (totp.changed) {
      updatedCount++;
      if (!dryRun) {
        await prisma.user.update({
          where: { id: u.id },
          data: { totp_secret_encrypted: totp.nextValue },
        });
      }
    }
  }

  // 6. Encrypted AppSettings (known sensitive keys + any versioned v1:* ciphertext)
  const settings = await prisma.appSetting.findMany({
    where: {
      OR: [
        { key: { in: [...ENCRYPTED_APP_SETTINGS] } },
        { value: { startsWith: "v1:" } },
      ],
    },
    select: { key: true, value: true },
  });
  for (const st of settings) {
    const next = rotateField(
      enc,
      primaryOnlyEnc,
      st.value,
      `appSetting[${st.key}]`,
    );
    if (next.verified) verifiedCount++;
    if (next.changed) {
      updatedCount++;
      if (!dryRun && next.nextValue !== undefined) {
        await prisma.appSetting.update({
          where: { key: st.key },
          data: { value: next.nextValue },
        });
      }
    }
  }

  return {
    dryRun,
    targetKeyId: enc.getKeyId(),
    updatedCount,
    verifiedCount,
  };
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const primaryKey = process.env.ENCRYPTION_KEY;
  if (!primaryKey) {
    throw new Error("ENCRYPTION_KEY environment variable is required");
  }
  const previousKeys = process.env.ENCRYPTION_PREVIOUS_KEYS;
  const keyId = process.env.ENCRYPTION_KEY_ID;
  const enc = new EnvelopeEncryption(primaryKey, previousKeys, keyId);
  const primaryOnlyEnc = new EnvelopeEncryption(primaryKey, undefined, keyId);

  const pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL ?? "",
    max: 4,
  });
  const adapter = new PrismaPg(pool);
  const prisma = new PrismaClient({ adapter });

  console.log(
    `[forge:rotate-encryption-key] Target keyId=${enc.getKeyId()} dryRun=${options.dryRun}`,
  );

  try {
    const summary = await runKeyRotation(
      prisma,
      enc,
      primaryOnlyEnc,
      options,
    );
    console.log(
      `[forge:rotate-encryption-key] Complete. Verified ${summary.verifiedCount} field(s); ${summary.dryRun ? "would update" : "updated"} ${summary.updatedCount} record(s).`,
    );
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((err: unknown) => {
    console.error(
      "[forge:rotate-encryption-key] Failed:",
      err instanceof Error ? err.message : String(err),
    );
    process.exit(1);
  });
}
