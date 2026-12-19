# Runbook: Disaster Recovery & Platform Restore (`restore.sh`)

This runbook documents the team procedure for recovering **Bedrock Forge** onto a clean server in minutes using `./restore.sh`, covering both **server hardware/OS failures (`--mode crash`)** and **security incidents (`--mode breach`)**.

---

## 1. Recovery Vault & Backup Location

All recovery credentials are stored in the shared team **Bitwarden** vault under the Secure Note:
**`Forge — Disaster Recovery`**

- **Google Drive Backups Folder:** `https://drive.google.com/drive/folders/1d0ywbGstG_dAoGZHZQov-G-OSQRywjQ7` *(private — requires an authorized team Google account or `rclone.conf`)*

| Field in `Forge — Disaster Recovery` | Required | Purpose |
| :--- | :---: | :--- |
| `Master Encryption Key (ENCRYPTION_KEY)` | Yes | 64-hex AES-256-GCM key from `.env`. Required to decrypt SSH keys, WordPress DB credentials, and `rclone.conf.enc`. |
| `Domain (DOMAIN)` | Yes | Public origin URL (e.g. `https://forge.example.com`). |
| `Google Drive Folder (GDRIVE_FOLDER)` | Yes | `https://drive.google.com/drive/folders/1d0ywbGstG_dAoGZHZQov-G-OSQRywjQ7` (configured in **Settings → System Backup**). |
| `Rclone Config (rclone.conf)` | Optional | Allows `./restore.sh` to pull `forge-system-*.tar.gz` directly from Google Drive without downloading via browser. |
| `Origin SSL Cert & Key` | Optional | Cloudflare Origin TLS certificate + private key (15-year validity) for instant HTTPS setup without waiting on DNS/Certbot. |

> Keep **Settings → System Backup** enabled in the Forge dashboard (recommended retention: **14–30 daily backups**) so clean pre-incident restore points are always available.

---

## 2. Scenario A — Server Crash / Migration (`--mode crash`)

**Target RTO:** ~5 minutes on a fresh Ubuntu 24.04 VPS (2 vCPU / 4 GB RAM).

1. Provision a clean Ubuntu 24.04 VPS and point the domain's DNS `A` record to the new server IP.
2. Acquire the latest `forge-system-*.tar.gz` bundle using **either**:
   - **Browser download (zero token dependencies):** Open the [Google Drive Backups Folder](https://drive.google.com/drive/folders/1d0ywbGstG_dAoGZHZQov-G-OSQRywjQ7), download the newest `forge-system-*.tar.gz`, and upload it:
     ```bash
     scp forge-system-*.tar.gz root@<NEW_SERVER_IP>:/tmp/backup.tar.gz
     ```
   - **Direct Google Drive pull:** Save `rclone.conf` from Bitwarden (`Forge — Disaster Recovery`) to `/tmp/rclone.conf` (`chmod 600 /tmp/rclone.conf`) on the new server; `./restore.sh` deletes it automatically upon completion.
3. SSH into the new server, clone the repository, and execute `./restore.sh`:

   **Option 1 — Using uploaded local bundle:**
   ```bash
   git clone https://github.com/garamahq/bedrock-forge.git /home/forge
   cd /home/forge

   sudo ./restore.sh \
     --mode crash \
     --domain https://forge.example.com \
     --bundle /tmp/backup.tar.gz \
     --setup-nginx \
     --setup-firewall
   ```

   **Option 2 — Direct pull from Google Drive:**
   ```bash
   git clone https://github.com/garamahq/bedrock-forge.git /home/forge
   cd /home/forge

   sudo ./restore.sh \
     --mode crash \
     --domain https://forge.example.com \
     --gdrive-folder "https://drive.google.com/drive/folders/1d0ywbGstG_dAoGZHZQov-G-OSQRywjQ7" \
     --rclone-conf /tmp/rclone.conf \
     --latest \
     --setup-nginx \
     --setup-firewall
   ```

4. When prompted, paste `ENCRYPTION_KEY` from Bitwarden (`Forge — Disaster Recovery`, hidden input).

---

## 3. Scenario B — Security Breach Recovery (`--mode breach`)

Use `--mode breach` whenever host compromise or `.env` exposure is suspected. Never reuse the compromised VPS.

1. **Isolate/power off the compromised server immediately** in your cloud provider console (take a provider disk snapshot first if forensic analysis is needed).
2. Provision a clean Ubuntu 24.04 VPS and update DNS to the new IP.
3. Select a **clean backup created prior to the breach timestamp**:
   ```bash
   git clone https://github.com/garamahq/bedrock-forge.git /home/forge
   cd /home/forge

   # Optional: inspect available backups in Google Drive
   ./restore.sh \
     --gdrive-folder "https://drive.google.com/drive/folders/1d0ywbGstG_dAoGZHZQov-G-OSQRywjQ7" \
     --rclone-conf /tmp/rclone.conf \
     --list-backups
   ```
4. Execute breach-mode recovery:
   ```bash
   sudo ./restore.sh \
     --mode breach \
     --domain https://forge.example.com \
     --bundle /tmp/clean-backup.tar.gz \
     --setup-nginx \
     --setup-firewall
   ```
   *(Or pass `--gdrive-folder ... --rclone-conf /tmp/rclone.conf --backup <CLEAN_FILENAME>`).*

5. **What `--mode breach` automates:**
   - Verifies the old `ENCRYPTION_KEY` against `manifest.json`.
   - Generates brand-new `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, and a brand-new 64-hex `ENCRYPTION_KEY`.
   - Restores PostgreSQL and `rclone.conf.enc`, runs a dry-run decryption check across every encrypted model (`Server`, `CyberPanel`, `WpDbCredentials`, `Environment`, `NotificationChannel`, `User` MFA/TOTP, `AppSetting`), re-encrypts all records with the new `ENCRYPTION_KEY`, truncates `refresh_tokens`, flushes Redis, and permanently removes the old key from `.env`.
6. **Mandatory Post-Breach External Actions:**
   - **Update Bitwarden (`Forge — Disaster Recovery`) immediately** with the newly printed `ENCRYPTION_KEY`.
   - **Rotate SSH keys:** Generate a new global/per-server SSH keypair in Forge, deploy the new public key to managed WordPress servers, and remove the old public key from `~/.ssh/authorized_keys` on every managed server.
   - **Rotate external integrations:** Re-link Google Drive OAuth/Service Account, and rotate GitHub, Cloudflare, PageSpeed, and Slack/Google Chat/Webhook secrets.
   - **Audit accounts & trigger a fresh backup:** Reset admin passwords, audit **Settings → Users** and **Audit Logs** for unauthorized changes, and click **Backup Now** in **Settings → System Backup** so Google Drive stores a fresh bundle encrypted with the new `ENCRYPTION_KEY`.

---

## 4. CLI Reference & Exit Codes

Run `./restore.sh --help` for the full flag list, or run `sudo ./restore.sh` with no arguments to use the interactive step-by-step wizard.

| Exit Code | Meaning |
| :---: | :--- |
| `0` | Restore completed and `/health` + `/worker/health` checks passed. |
| `1` | Argument, permission, disk capacity (`< 5 GiB`), or host package error. |
| `2` | Backup archive missing, unreadable, or invalid `forge-system-bundle-v1` structure. |
| `3` | `ENCRYPTION_KEY` invalid or SHA-256 fingerprint does not match `manifest.json`. |
| `4` | PostgreSQL `pg_restore` or Prisma migration failure. |
| `5` | Breach-mode key rotation verification failed (previous key preserved safely). |
| `6` | Application containers did not pass `/health` within 180 seconds. |

---

## 5. Post-Restore Verification Checklist

```bash
cd /home/forge

# 1. All 5 services (postgres, redis, forge-api, forge-worker, web) are Up & healthy
docker compose ps

# 2. API health probe
curl -fsS http://127.0.0.1:3001/health

# 3. Worker health probe
docker compose exec -T forge-worker wget -qO- http://127.0.0.1:3001/worker/health

# 4. Confirm BullMQ schedules rehydrated into Redis
docker compose logs forge-api | grep -i "Rehydrated repeatable schedulers"
```

- If you are locked out by an IP allowlist rule after changing networks during an emergency, pass `--disable-ip-allowlist` (or set `ENABLE_IP_ALLOWLIST=false` in `/home/forge/.env` and run `docker compose up -d forge-api`), update the allowlist in **Settings → Security**, and re-enable `ENABLE_IP_ALLOWLIST=true`.
- If managed WordPress servers restrict SSH port `22` by source IP, add the new Forge server public IP printed at the end of `./restore.sh` to their firewall rules.
