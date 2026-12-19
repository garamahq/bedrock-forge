#!/usr/bin/env bash
# Bedrock Forge — Disaster Recovery & Platform Restore CLI
#
# Restores a complete Bedrock Forge instance from a `forge-system-bundle-v1`
# archive (.tar.gz) onto a clean Linux host in either:
#   - Standard Crash Recovery mode (--mode crash)
#   - Security Breach Recovery mode (--mode breach, with full key rotation)
#
# Exit codes:
#   0  Success (or --help / --list-backups)
#   1  General argument, permission, disk, or system command error
#   2  Backup bundle missing, corrupted, or invalid format
#   3  ENCRYPTION_KEY format invalid or fingerprint mismatch with manifest.json
#   4  PostgreSQL pg_restore or Prisma migration failure
#   5  Breach-mode encryption key rotation failure (previous key preserved)
#   6  Service health check timeout

set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

# ── Logging helpers ───────────────────────────────────────────────────────────
ok()   { echo -e "\033[0;32m✔  $*\033[0m"; }
info() { echo -e "\033[0;36mℹ  $*\033[0m"; }
warn() { echo -e "\033[0;33m⚠  $*\033[0m"; }
step() { echo -e "\033[1;35m▶  $*\033[0m"; }
die()  {
  local code="$1"
  shift
  echo -e "\033[0;31m✖  $*\033[0m" >&2
  exit "$code"
}

# ── State & secure cleanup trap ───────────────────────────────────────────────
WORK_DIR=""
RCLONE_CONF_PATH=""
ENCRYPTION_KEY_FILE=""
LIST_BACKUPS_ONLY=false

cleanup() {
  if [[ -n "$WORK_DIR" && -d "$WORK_DIR" ]]; then
    rm -rf "$WORK_DIR" 2>/dev/null || true
  fi
  if [[ "${RESTORE_KEEP_INPUT_FILES:-false}" != "true" && "$LIST_BACKUPS_ONLY" == "false" ]]; then
    if [[ -n "$ENCRYPTION_KEY_FILE" && -f "$ENCRYPTION_KEY_FILE" ]]; then
      rm -f "$ENCRYPTION_KEY_FILE" 2>/dev/null || true
    fi
    if [[ -n "$RCLONE_CONF_PATH" && -f "$RCLONE_CONF_PATH" ]]; then
      rm -f "$RCLONE_CONF_PATH" 2>/dev/null || true
    fi
  fi
}
trap cleanup EXIT INT TERM

usage() {
  cat <<'EOF'
Bedrock Forge — Disaster Recovery & Platform Restore CLI

Usage:
  ./restore.sh [OPTIONS]

Modes:
  --mode <crash|breach>         Restore mode:
                                  crash  — preserve ENCRYPTION_KEY, regenerate DB/Redis/JWT secrets
                                  breach — rotate ENCRYPTION_KEY across all DB ciphertexts & revoke sessions

Backup Source (choose local bundle OR Google Drive):
  --bundle <FILE>               Path to local forge-system-*.tar.gz archive
  --gdrive-folder <ID_OR_URL>   Google Drive folder ID or URL containing system backups
  --rclone-conf <FILE>          Path to temporary rclone.conf (deleted automatically after restore)
  --latest                      Download the newest forge-system-*.tar.gz from Google Drive
  --backup <FILENAME>           Download a specific forge-system-*.tar.gz from Google Drive
  --list-backups                List available backups in Google Drive and exit

Platform & Security Options:
  --domain <URL>                Public origin URL (e.g. https://forge.example.com)
  --encryption-key-file <FILE>  Read 64-hex ENCRYPTION_KEY from file instead of hidden prompt (deleted after read)
  --disable-ip-allowlist        Set ENABLE_IP_ALLOWLIST=false in .env to prevent operator lockout
  --build                       Build Docker images locally instead of pulling from GHCR
  --registry-prefix <PREFIX>    Container registry image prefix (default: ghcr.io/garamahq/bedrock-forge)
  --image-tag <TAG>             Override Docker image tag (defaults to manifest imageTag or latest)
  --setup-nginx                 Install and configure host Nginx reverse proxy for --domain
  --ssl-cert <FILE>             Path to TLS certificate PEM (e.g. Cloudflare Origin cert) for Nginx
  --ssl-key <FILE>              Path to TLS private key PEM for Nginx
  --letsencrypt-email <EMAIL>   Obtain Let's Encrypt TLS certificate via Certbot for Nginx
  --setup-firewall              Configure UFW to allow only 22/tcp, 80/tcp, and 443/tcp
  --force                       Skip confirmation prompt when overwriting existing containers/volumes
  -h, --help                    Show this help text

Exit Codes:
  0  Restore succeeded and all health checks passed
  1  Invalid arguments, missing permissions, low disk space, or command error
  2  Invalid, missing, or corrupted backup bundle
  3  ENCRYPTION_KEY format invalid or SHA-256 fingerprint mismatch
  4  Database restore (pg_restore) or Prisma migration failed
  5  Breach-mode key rotation failed (previous key kept intact)
  6  Health verification timed out
EOF
}

# ── Parse CLI arguments ───────────────────────────────────────────────────────
MODE=""
DOMAIN=""
BUNDLE_PATH=""
GDRIVE_FOLDER_RAW=""
USE_LATEST=false
BACKUP_FILENAME=""
DISABLE_IP_ALLOWLIST=false
FORCE_BUILD=false
REGISTRY_PREFIX="${FORGE_REGISTRY_PREFIX:-ghcr.io/garamahq/bedrock-forge}"
CLI_IMAGE_TAG=""
SETUP_NGINX=false
SSL_CERT_PATH=""
SSL_KEY_PATH=""
LETSENCRYPT_EMAIL=""
SETUP_FIREWALL=false
FORCE_OVERWRITE=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    --mode)
      [[ $# -ge 2 ]] || die 1 "--mode requires a value (crash or breach)"
      MODE="$2"
      shift 2
      ;;
    --domain)
      [[ $# -ge 2 ]] || die 1 "--domain requires a URL (e.g. https://forge.example.com)"
      DOMAIN="$2"
      shift 2
      ;;
    --bundle)
      [[ $# -ge 2 ]] || die 1 "--bundle requires a file path"
      BUNDLE_PATH="$2"
      shift 2
      ;;
    --gdrive-folder)
      [[ $# -ge 2 ]] || die 1 "--gdrive-folder requires a Drive folder ID or URL"
      GDRIVE_FOLDER_RAW="$2"
      shift 2
      ;;
    --rclone-conf)
      [[ $# -ge 2 ]] || die 1 "--rclone-conf requires a file path"
      RCLONE_CONF_PATH="$2"
      shift 2
      ;;
    --latest)
      USE_LATEST=true
      shift
      ;;
    --backup)
      [[ $# -ge 2 ]] || die 1 "--backup requires a filename"
      BACKUP_FILENAME="$2"
      shift 2
      ;;
    --list-backups)
      LIST_BACKUPS_ONLY=true
      shift
      ;;
    --encryption-key-file)
      [[ $# -ge 2 ]] || die 1 "--encryption-key-file requires a file path"
      ENCRYPTION_KEY_FILE="$2"
      shift 2
      ;;
    --disable-ip-allowlist)
      DISABLE_IP_ALLOWLIST=true
      shift
      ;;
    --build)
      FORCE_BUILD=true
      shift
      ;;
    --registry-prefix)
      [[ $# -ge 2 ]] || die 1 "--registry-prefix requires a value"
      REGISTRY_PREFIX="$2"
      shift 2
      ;;
    --image-tag)
      [[ $# -ge 2 ]] || die 1 "--image-tag requires a value"
      CLI_IMAGE_TAG="$2"
      shift 2
      ;;
    --setup-nginx)
      SETUP_NGINX=true
      shift
      ;;
    --ssl-cert)
      [[ $# -ge 2 ]] || die 1 "--ssl-cert requires a file path"
      SSL_CERT_PATH="$2"
      shift 2
      ;;
    --ssl-key)
      [[ $# -ge 2 ]] || die 1 "--ssl-key requires a file path"
      SSL_KEY_PATH="$2"
      shift 2
      ;;
    --letsencrypt-email)
      [[ $# -ge 2 ]] || die 1 "--letsencrypt-email requires an email address"
      LETSENCRYPT_EMAIL="$2"
      shift 2
      ;;
    --setup-firewall)
      SETUP_FIREWALL=true
      shift
      ;;
    --force)
      FORCE_OVERWRITE=true
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      die 1 "Unknown argument: $1 (run ./restore.sh --help for usage)"
      ;;
  esac
done

# ── Helpers ───────────────────────────────────────────────────────────────────
normalize_gdrive_folder_id() {
  local raw="$1"
  local cleaned="${raw%%\?*}"
  cleaned="${cleaned%%#*}"
  cleaned="${cleaned%/}"
  if [[ "$cleaned" == *"/folders/"* ]]; then
    cleaned="${cleaned##*/folders/}"
    cleaned="${cleaned%%/*}"
  fi
  if [[ ! "$cleaned" =~ ^[a-zA-Z0-9_-]{10,}$ ]]; then
    die 1 "Invalid Google Drive folder ID or URL: $raw"
  fi
  printf '%s' "$cleaned"
}

detect_rclone_remote_name() {
  local conf="$1"
  local remote
  remote="$(awk -F'[][]' '/^\[[^]]+\]/ { print $2; exit }' "$conf" 2>/dev/null || true)"
  if [[ -z "$remote" ]]; then
    die 1 "No remote section found in rclone config: $conf"
  fi
  printf '%s' "$remote"
}

compute_sha256_prefix16() {
  local input="$1"
  if command -v sha256sum >/dev/null 2>&1; then
    printf '%s' "$input" | sha256sum | awk '{print substr($1,1,16)}'
  elif command -v shasum >/dev/null 2>&1; then
    printf '%s' "$input" | shasum -a 256 | awk '{print substr($1,1,16)}'
  else
    printf '%s' "$input" | openssl dgst -sha256 | awk '{print substr($NF,1,16)}'
  fi
}

ensure_apt_packages() {
  local missing=()
  local pkg
  for pkg in "$@"; do
    case "$pkg" in
      jq|curl|openssl|tar|rclone|nginx|certbot|ufw)
        command -v "$pkg" >/dev/null 2>&1 || missing+=("$pkg")
        ;;
      python3-certbot-nginx)
        dpkg -s python3-certbot-nginx >/dev/null 2>&1 || missing+=("$pkg")
        ;;
    esac
  done
  if [[ "${#missing[@]}" -gt 0 ]]; then
    if ! command -v apt-get >/dev/null 2>&1; then
      die 1 "Missing required packages (${missing[*]}) and apt-get is unavailable."
    fi
    [[ "${EUID:-$(id -u)}" -eq 0 ]] || die 1 "Root privileges (sudo) are required to install missing packages: ${missing[*]}"
    info "Installing missing host packages: ${missing[*]}…"
    DEBIAN_FRONTEND=noninteractive apt-get update -qq
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "${missing[@]}"
  fi
}

ensure_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    [[ "${EUID:-$(id -u)}" -eq 0 ]] || die 1 "Docker is not installed. Re-run with sudo so restore.sh can install Docker."
    info "Installing Docker Engine…"
    ensure_apt_packages curl
    curl -fsSL https://get.docker.com | sh
    if command -v systemctl >/dev/null 2>&1; then
      systemctl enable --now docker || true
    fi
  fi
  docker info >/dev/null 2>&1 || die 1 "Docker daemon is not running or current user lacks Docker permissions."
  docker compose version >/dev/null 2>&1 || die 1 "Docker Compose v2 is required."
}

set_env_kv() {
  local key="$1"
  local value="$2"
  local file="${3:-.env}"
  local tmp_env="${file}.tmp.$$"
  if [[ -f "$file" ]]; then
    awk -v k="$key" -v v="$value" '
      BEGIN { updated = 0 }
      index($0, k "=") == 1 {
        print k "=" v
        updated = 1
        next
      }
      { print }
      END {
        if (!updated) print k "=" v
      }
    ' "$file" > "$tmp_env"
  else
    printf '%s=%s\n' "$key" "$value" > "$tmp_env"
  fi
  chmod 600 "$tmp_env"
  mv "$tmp_env" "$file"
}

remove_env_key() {
  local key="$1"
  local file="${2:-.env}"
  local tmp_env="${file}.tmp.$$"
  [[ -f "$file" ]] || return 0
  awk -v k="$key" 'index($0, k "=") != 1 { print }' "$file" > "$tmp_env"
  chmod 600 "$tmp_env"
  mv "$tmp_env" "$file"
}

# ── Handle --list-backups early without modifying system state ────────────────
if [[ "$LIST_BACKUPS_ONLY" == "true" ]]; then
  [[ -n "$GDRIVE_FOLDER_RAW" ]] || die 1 "--list-backups requires --gdrive-folder <ID_OR_URL>"
  [[ -n "$RCLONE_CONF_PATH" && -f "$RCLONE_CONF_PATH" ]] || die 1 "--list-backups requires an existing --rclone-conf <FILE>"
  ensure_apt_packages rclone
  FOLDER_ID="$(normalize_gdrive_folder_id "$GDRIVE_FOLDER_RAW")"
  REMOTE_NAME="$(detect_rclone_remote_name "$RCLONE_CONF_PATH")"
  info "Listing system backups in Google Drive folder ${FOLDER_ID}:"
  rclone lsl \
    --config "$RCLONE_CONF_PATH" \
    --drive-root-folder-id "$FOLDER_ID" \
    --include "forge-system-*.tar.gz" \
    "${REMOTE_NAME}:" | sort -k2,3
  exit 0
fi

# ── Prevent concurrent restore runs ───────────────────────────────────────────
LOCK_FILE="${RESTORE_LOCK_FILE:-/tmp/bedrock_forge_restore.lock}"
exec 200>"$LOCK_FILE"
if ! flock -n 200; then
  die 1 "Another restore.sh process is currently running (lock: $LOCK_FILE)."
fi

echo ""
echo "╔════════════════════════════════════════════════════╗"
echo "║      Bedrock Forge — Disaster Recovery Restore     ║"
echo "╚════════════════════════════════════════════════════╝"
echo ""

# ── Interactive wizard fallback when flags are omitted ────────────────────────
if [[ -z "$MODE" ]]; then
  if [[ ! -t 0 ]]; then
    die 1 "--mode <crash|breach> is required in non-interactive mode."
  fi
  echo "Select restore mode:"
  echo "  [1] crash  — Server failure / hardware migration (keep ENCRYPTION_KEY)"
  echo "  [2] breach — Security breach recovery (rotate ENCRYPTION_KEY & revoke sessions)"
  read -r -p "Enter choice (1 or 2): " mode_choice
  case "$mode_choice" in
    1|crash)  MODE="crash" ;;
    2|breach) MODE="breach" ;;
    *) die 1 "Invalid restore mode selection: $mode_choice" ;;
  esac
fi

if [[ "$MODE" != "crash" && "$MODE" != "breach" ]]; then
  die 1 "Invalid --mode '$MODE' (expected 'crash' or 'breach')."
fi

if [[ -z "$BUNDLE_PATH" && -z "$GDRIVE_FOLDER_RAW" ]]; then
  if [[ ! -t 0 ]]; then
    die 1 "Specify either --bundle <FILE> or --gdrive-folder <ID_OR_URL> with --rclone-conf <FILE>."
  fi
  echo ""
  echo "Select backup archive source:"
  echo "  [1] Local archive file on this server (forge-system-*.tar.gz)"
  echo "  [2] Download directly from Google Drive via rclone.conf"
  read -r -p "Enter choice (1 or 2): " src_choice
  case "$src_choice" in
    1)
      read -r -p "Path to local backup .tar.gz: " BUNDLE_PATH
      ;;
    2)
      read -r -p "Google Drive folder ID or URL: " GDRIVE_FOLDER_RAW
      read -r -p "Path to temporary rclone.conf: " RCLONE_CONF_PATH
      if [[ "$MODE" == "breach" ]]; then
        read -r -p "Clean backup filename before breach (leave blank for latest): " BACKUP_FILENAME
        [[ -z "$BACKUP_FILENAME" ]] && USE_LATEST=true
      else
        USE_LATEST=true
      fi
      ;;
    *)
      die 1 "Invalid backup source selection: $src_choice"
      ;;
  esac
fi

if [[ -n "$BUNDLE_PATH" && -n "$GDRIVE_FOLDER_RAW" ]]; then
  die 1 "Specify either --bundle or --gdrive-folder, not both."
fi

if [[ -n "$GDRIVE_FOLDER_RAW" ]]; then
  [[ -n "$RCLONE_CONF_PATH" && -f "$RCLONE_CONF_PATH" ]] || die 1 "--gdrive-folder requires an existing --rclone-conf <FILE>."
  if [[ "$USE_LATEST" == "false" && -z "$BACKUP_FILENAME" ]]; then
    USE_LATEST=true
  fi
fi

if [[ -z "$DOMAIN" ]]; then
  if [[ -t 0 ]]; then
    read -r -p "Public platform URL (e.g. https://forge.example.com): " DOMAIN
  else
    die 1 "--domain <URL> is required."
  fi
fi
DOMAIN="${DOMAIN%/}"
if [[ ! "$DOMAIN" =~ ^https?://[^[:space:]/]+$ ]]; then
  die 1 "Invalid --domain '$DOMAIN' (expected origin format like https://forge.example.com)."
fi
DOMAIN_HOST="${DOMAIN#http://}"
DOMAIN_HOST="${DOMAIN_HOST#https://}"

if [[ -n "$SSL_CERT_PATH" || -n "$SSL_KEY_PATH" ]]; then
  [[ -n "$SSL_CERT_PATH" && -f "$SSL_CERT_PATH" ]] || die 1 "--ssl-cert file not found: ${SSL_CERT_PATH:-<empty>}"
  [[ -n "$SSL_KEY_PATH" && -f "$SSL_KEY_PATH" ]] || die 1 "--ssl-key file not found: ${SSL_KEY_PATH:-<empty>}"
fi

# ── Phase 1: Preflight & Encryption Key Input ─────────────────────────────────
step "Phase 1/7: Preflight checks and encryption key validation"

[[ -f docker-compose.yml ]] || die 1 "docker-compose.yml not found in $SCRIPT_DIR"
[[ -f .env.example ]] || die 1 ".env.example not found in $SCRIPT_DIR"

MIN_FREE_KB="${RESTORE_MIN_FREE_KB:-$((5 * 1024 * 1024))}"
AVAIL_KB="$(df -Pk "$SCRIPT_DIR" | awk 'NR==2 {print $4}')"
if [[ "$AVAIL_KB" =~ ^[0-9]+$ ]] && (( AVAIL_KB < MIN_FREE_KB )); then
  die 1 "Insufficient free disk space ($((AVAIL_KB / 1024)) MiB available; minimum $((MIN_FREE_KB / 1024)) MiB required)."
fi

INPUT_ENCRYPTION_KEY=""
if [[ -n "$ENCRYPTION_KEY_FILE" ]]; then
  [[ -f "$ENCRYPTION_KEY_FILE" ]] || die 1 "Encryption key file not found: $ENCRYPTION_KEY_FILE"
  INPUT_ENCRYPTION_KEY="$(tr -d '[:space:]' < "$ENCRYPTION_KEY_FILE")"
  if [[ "$INPUT_ENCRYPTION_KEY" == ENCRYPTION_KEY=* ]]; then
    INPUT_ENCRYPTION_KEY="${INPUT_ENCRYPTION_KEY#ENCRYPTION_KEY=}"
  fi
  INPUT_ENCRYPTION_KEY="${INPUT_ENCRYPTION_KEY//\"/}"
  INPUT_ENCRYPTION_KEY="${INPUT_ENCRYPTION_KEY//\'/}"
else
  [[ -t 0 ]] || die 1 "Non-interactive mode requires --encryption-key-file <FILE>."
  read -r -s -p "Paste Master ENCRYPTION_KEY from Bitwarden (hidden): " INPUT_ENCRYPTION_KEY
  echo ""
  INPUT_ENCRYPTION_KEY="$(printf '%s' "$INPUT_ENCRYPTION_KEY" | tr -d '[:space:]')"
  if [[ "$INPUT_ENCRYPTION_KEY" == ENCRYPTION_KEY=* ]]; then
    INPUT_ENCRYPTION_KEY="${INPUT_ENCRYPTION_KEY#ENCRYPTION_KEY=}"
  fi
fi

if [[ ! "$INPUT_ENCRYPTION_KEY" =~ ^[0-9a-fA-F]{64}$ ]]; then
  die 3 "ENCRYPTION_KEY must be exactly 64 hexadecimal characters."
fi

# ── Phase 2: Host Bootstrap ───────────────────────────────────────────────────
step "Phase 2/7: Verifying host dependencies"
REQUIRED_PKGS=(curl openssl tar jq)
[[ -n "$GDRIVE_FOLDER_RAW" ]] && REQUIRED_PKGS+=(rclone)
if [[ "$SETUP_NGINX" == "true" ]]; then
  REQUIRED_PKGS+=(nginx)
  if [[ -n "$LETSENCRYPT_EMAIL" && -z "$SSL_CERT_PATH" ]]; then
    REQUIRED_PKGS+=(certbot python3-certbot-nginx)
  fi
fi
[[ "$SETUP_FIREWALL" == "true" ]] && REQUIRED_PKGS+=(ufw)

if [[ "${RESTORE_SKIP_HOST_BOOTSTRAP:-false}" != "true" ]]; then
  ensure_apt_packages "${REQUIRED_PKGS[@]}"
  ensure_docker
else
  for cmd in docker curl openssl tar jq; do
    command -v "$cmd" >/dev/null 2>&1 || die 1 "Required command not found: $cmd"
  done
fi

if [[ "$SETUP_FIREWALL" == "true" && "${RESTORE_SKIP_HOST_BOOTSTRAP:-false}" != "true" ]]; then
  [[ "${EUID:-$(id -u)}" -eq 0 ]] || die 1 "--setup-firewall requires root privileges (sudo)."
  info "Configuring UFW firewall (22/tcp, 80/tcp, 443/tcp)…"
  ufw allow 22/tcp >/dev/null
  ufw allow 80/tcp >/dev/null
  ufw allow 443/tcp >/dev/null
  ufw --force enable >/dev/null
  ok "UFW enabled (22, 80, 443)"
fi

if [[ "$FORCE_OVERWRITE" == "false" && -f .env ]]; then
  if docker compose ps -q postgres 2>/dev/null | grep -q .; then
    if [[ ! -t 0 ]]; then
      die 1 "Existing .env and running Postgres container detected. Pass --force to overwrite."
    fi
    warn "An existing Bedrock Forge deployment was detected in $SCRIPT_DIR."
    read -r -p "Type 'RESTORE' to overwrite the local database with the backup archive: " confirm_word
    [[ "$confirm_word" == "RESTORE" ]] || die 1 "Restore cancelled by operator."
  fi
fi

# ── Phase 3: Acquire & Verify Backup Bundle ───────────────────────────────────
step "Phase 3/7: Acquiring and verifying backup bundle"
WORK_DIR="$(mktemp -d /tmp/forge-restore-XXXXXX)"
chmod 700 "$WORK_DIR"
EXTRACT_DIR="$WORK_DIR/extracted"
mkdir -p "$EXTRACT_DIR"
chmod 700 "$EXTRACT_DIR"

ARCHIVE_FILE=""
if [[ -n "$BUNDLE_PATH" ]]; then
  [[ -f "$BUNDLE_PATH" ]] || die 2 "Backup bundle not found: $BUNDLE_PATH"
  ARCHIVE_FILE="$BUNDLE_PATH"
else
  FOLDER_ID="$(normalize_gdrive_folder_id "$GDRIVE_FOLDER_RAW")"
  REMOTE_NAME="$(detect_rclone_remote_name "$RCLONE_CONF_PATH")"
  RCLONE_SAFE_CONF="$WORK_DIR/rclone.bootstrap.conf"
  cp "$RCLONE_CONF_PATH" "$RCLONE_SAFE_CONF"
  chmod 600 "$RCLONE_SAFE_CONF"

  if [[ -z "$BACKUP_FILENAME" ]]; then
    info "Locating latest system backup in Google Drive folder ${FOLDER_ID}…"
    BACKUP_FILENAME="$(
      rclone lsf \
        --config "$RCLONE_SAFE_CONF" \
        --drive-root-folder-id "$FOLDER_ID" \
        --files-only \
        --include "forge-system-*.tar.gz" \
        "${REMOTE_NAME}:" | sort | tail -n 1
    )"
    [[ -n "$BACKUP_FILENAME" ]] || die 2 "No forge-system-*.tar.gz backups found in Google Drive folder ${FOLDER_ID}."
  fi

  info "Downloading ${BACKUP_FILENAME} from Google Drive…"
  if ! rclone copyto \
    --config "$RCLONE_SAFE_CONF" \
    --drive-root-folder-id "$FOLDER_ID" \
    "${REMOTE_NAME}:${BACKUP_FILENAME}" \
    "$WORK_DIR/${BACKUP_FILENAME}"; then
    die 2 "Failed to download ${BACKUP_FILENAME} from Google Drive."
  fi
  ARCHIVE_FILE="$WORK_DIR/${BACKUP_FILENAME}"
fi

if ! tar -xzf "$ARCHIVE_FILE" -C "$EXTRACT_DIR" 2>/dev/null; then
  die 2 "Archive is not a valid tar.gz bundle: $ARCHIVE_FILE"
fi

MANIFEST_FILE="$EXTRACT_DIR/manifest.json"
DUMP_FILE="$EXTRACT_DIR/db.dump"
ENC_RCLONE_FILE="$EXTRACT_DIR/rclone.conf.enc"

[[ -f "$MANIFEST_FILE" ]] || die 2 "Bundle is missing manifest.json (invalid Bedrock Forge system backup)."
[[ -s "$DUMP_FILE" ]] || die 2 "Bundle is missing or has an empty db.dump."

BUNDLE_FORMAT="$(jq -r '.format // empty' "$MANIFEST_FILE" 2>/dev/null || true)"
if [[ "$BUNDLE_FORMAT" != "forge-system-bundle-v1" ]]; then
  die 2 "Unsupported backup format '${BUNDLE_FORMAT:-unknown}' (expected 'forge-system-bundle-v1')."
fi

EXPECTED_FP="$(jq -r '.encryptionKeyFingerprint // empty' "$MANIFEST_FILE" 2>/dev/null || true)"
MANIFEST_IMAGE_TAG="$(jq -r '.imageTag // empty' "$MANIFEST_FILE" 2>/dev/null || true)"
INCLUDES_RCLONE="$(jq -r '.includesRcloneConfig // false' "$MANIFEST_FILE" 2>/dev/null || echo "false")"
BUNDLE_CREATED_AT="$(jq -r '.createdAt // "unknown"' "$MANIFEST_FILE" 2>/dev/null || echo "unknown")"

if [[ -n "$EXPECTED_FP" && "$EXPECTED_FP" != "null" ]]; then
  ACTUAL_FP="$(compute_sha256_prefix16 "$INPUT_ENCRYPTION_KEY")"
  LOWER_KEY="${INPUT_ENCRYPTION_KEY,,}"
  LOWER_FP="$(compute_sha256_prefix16 "$LOWER_KEY")"

  if [[ "${ACTUAL_FP,,}" == "${EXPECTED_FP,,}" ]]; then
    ok "Encryption key verified against backup manifest (fingerprint: ${EXPECTED_FP}, created: ${BUNDLE_CREATED_AT})"
  elif [[ "${LOWER_FP,,}" == "${EXPECTED_FP,,}" ]]; then
    INPUT_ENCRYPTION_KEY="$LOWER_KEY"
    ok "Encryption key verified against backup manifest (fingerprint: ${EXPECTED_FP}, created: ${BUNDLE_CREATED_AT})"
  else
    die 3 "ENCRYPTION_KEY mismatch! Provided key fingerprint (${ACTUAL_FP}) does not match backup manifest (${EXPECTED_FP}). Aborting."
  fi
else
  warn "Backup manifest does not record an encryptionKeyFingerprint — skipping pre-flight fingerprint check."
fi

# ── Phase 4: Provision .env Secrets & Docker Images ───────────────────────────
step "Phase 4/7: Provisioning environment secrets and Docker images"

RESOLVED_IMAGE_TAG="latest"
if [[ -n "$CLI_IMAGE_TAG" ]]; then
  RESOLVED_IMAGE_TAG="$CLI_IMAGE_TAG"
elif [[ -n "$MANIFEST_IMAGE_TAG" && "$MANIFEST_IMAGE_TAG" != "null" && "$MANIFEST_IMAGE_TAG" != *-dirty-* ]]; then
  RESOLVED_IMAGE_TAG="$MANIFEST_IMAGE_TAG"
fi

POSTGRES_USER="forge"
POSTGRES_DB="bedrock_forge"
POSTGRES_PASSWORD="$(openssl rand -hex 16)"
REDIS_PASSWORD="$(openssl rand -hex 16)"
JWT_SECRET="$(openssl rand -hex 32)"
JWT_REFRESH_SECRET="$(openssl rand -hex 32)"
NEW_BREACH_KEY=""

cp .env.example .env
chmod 600 .env

set_env_kv NODE_ENV "production" .env
set_env_kv CORS_ORIGIN "$DOMAIN" .env
set_env_kv IMAGE_TAG "$RESOLVED_IMAGE_TAG" .env
set_env_kv POSTGRES_USER "$POSTGRES_USER" .env
set_env_kv POSTGRES_DB "$POSTGRES_DB" .env
set_env_kv POSTGRES_PASSWORD "$POSTGRES_PASSWORD" .env
set_env_kv DATABASE_URL "postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@postgres:5432/${POSTGRES_DB}" .env
set_env_kv REDIS_PASSWORD "$REDIS_PASSWORD" .env
set_env_kv REDIS_URL "redis://:${REDIS_PASSWORD}@redis:6379" .env
set_env_kv JWT_SECRET "$JWT_SECRET" .env
set_env_kv JWT_REFRESH_SECRET "$JWT_REFRESH_SECRET" .env

if [[ "$DISABLE_IP_ALLOWLIST" == "true" ]]; then
  set_env_kv ENABLE_IP_ALLOWLIST "false" .env
fi

if [[ "$MODE" == "breach" ]]; then
  NEW_BREACH_KEY="$(openssl rand -hex 32)"
  if [[ "${NEW_BREACH_KEY,,}" == "${INPUT_ENCRYPTION_KEY,,}" ]]; then
    NEW_BREACH_KEY="$(openssl rand -hex 32)"
  fi
  set_env_kv ENCRYPTION_KEY "$NEW_BREACH_KEY" .env
  set_env_kv ENCRYPTION_PREVIOUS_KEYS "$INPUT_ENCRYPTION_KEY" .env
  info "Breach mode active: staged fresh master ENCRYPTION_KEY for full database re-encryption."
else
  set_env_kv ENCRYPTION_KEY "$INPUT_ENCRYPTION_KEY" .env
  remove_env_key ENCRYPTION_PREVIOUS_KEYS .env
fi

prepare_images() {
  local tag="$1"
  local local_forge="bedrock-forge/forge:${tag}"
  local local_web="bedrock-forge/web:${tag}"

  if [[ "$FORCE_BUILD" == "true" ]]; then
    info "Building Docker images locally (--build)…"
    docker compose -f docker-compose.yml -f docker-compose.build.yml build forge-api web
    return 0
  fi

  if docker image inspect "$local_forge" >/dev/null 2>&1 && docker image inspect "$local_web" >/dev/null 2>&1; then
    ok "Docker images (${tag}) already present locally"
    return 0
  fi

  local remote_forge="${REGISTRY_PREFIX}/forge:${tag}"
  local remote_web="${REGISTRY_PREFIX}/web:${tag}"
  info "Pulling prebuilt images from ${REGISTRY_PREFIX} (tag: ${tag})…"
  if docker pull "$remote_forge" && docker pull "$remote_web"; then
    docker tag "$remote_forge" "$local_forge"
    docker tag "$remote_web" "$local_web"
    ok "Pulled and tagged ${local_forge} and ${local_web}"
    return 0
  fi

  if [[ "$tag" != "latest" ]]; then
    warn "Tag '${tag}' not found in registry; falling back to 'latest'…"
    RESOLVED_IMAGE_TAG="latest"
    set_env_kv IMAGE_TAG "latest" .env
    if docker pull "${REGISTRY_PREFIX}/forge:latest" && docker pull "${REGISTRY_PREFIX}/web:latest"; then
      docker tag "${REGISTRY_PREFIX}/forge:latest" "bedrock-forge/forge:latest"
      docker tag "${REGISTRY_PREFIX}/web:latest" "bedrock-forge/web:latest"
      ok "Pulled and tagged latest images from ${REGISTRY_PREFIX}"
      return 0
    fi
  fi

  warn "Registry pull unavailable — falling back to local Docker build…"
  docker compose -f docker-compose.yml -f docker-compose.build.yml build forge-api web
}

prepare_images "$RESOLVED_IMAGE_TAG"

# ── Phase 5: Start Infra, Restore PostgreSQL & Rclone Config ─────────────────
step "Phase 5/7: Restoring PostgreSQL database and Google Drive configuration"

docker compose stop forge-api forge-worker web >/dev/null 2>&1 || true
docker compose up -d postgres redis

PG_RETRIES=30
until docker compose exec -T postgres pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB" >/dev/null 2>&1; do
  PG_RETRIES=$((PG_RETRIES - 1))
  [[ "$PG_RETRIES" -gt 0 ]] || die 4 "PostgreSQL container failed to become ready."
  sleep 2
done

# Ensure the Postgres user password matches the newly generated .env password
# even if an existing postgres_data volume was reused with --force.
docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  -c "ALTER USER \"${POSTGRES_USER}\" WITH PASSWORD '${POSTGRES_PASSWORD}';" >/dev/null

# Reset public schema cleanly before pg_restore to prevent schema drift leftovers
if ! docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  -c "DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO \"${POSTGRES_USER}\"; GRANT ALL ON SCHEMA public TO public;" >/dev/null; then
  die 4 "Failed to prepare clean PostgreSQL schema prior to pg_restore."
fi

info "Restoring db.dump via pg_restore…"
if ! docker compose exec -T postgres pg_restore \
  -U "$POSTGRES_USER" \
  -d "$POSTGRES_DB" \
  --no-owner \
  --no-privileges \
  --exit-on-error < "$DUMP_FILE"; then
  die 4 "pg_restore failed while importing db.dump."
fi
ok "PostgreSQL database restored"

info "Applying Prisma migrations (pre-cutover)…"
if ! docker compose run --rm -T --no-deps -e RUN_MIGRATIONS_ONLY=true forge-api; then
  die 4 "Prisma database migrations failed after restore."
fi
ok "Database schema migrations up to date"

if [[ "$INCLUDES_RCLONE" == "true" && -f "$ENC_RCLONE_FILE" ]]; then
  info "Decrypting bundled rclone.conf.enc into forge-rclone volume…"
  if ! docker compose run --rm -T --no-deps --entrypoint node forge-api -e '
    const fs = require("fs");
    const path = require("path");
    const { EnvelopeEncryption } = require("./packages/shared/dist/encryption");
    const enc = new EnvelopeEncryption(
      process.env.ENCRYPTION_KEY,
      process.env.ENCRYPTION_PREVIOUS_KEYS,
      process.env.ENCRYPTION_KEY_ID,
    );
    const cipher = fs.readFileSync(0, "utf8").trim();
    const plain = enc.decrypt(cipher);
    const target = process.env.RCLONE_CONFIG_PATH || "/home/node/.config/rclone/rclone.conf";
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, plain, { mode: 0o600 });
    fs.chmodSync(target, 0o600);
  ' < "$ENC_RCLONE_FILE"; then
    die 4 "Failed to decrypt bundled rclone.conf.enc."
  fi
  ok "Google Drive rclone configuration restored"
fi

# ── Phase 6: Breach-Mode Encryption Key Rotation & Session Purge ──────────────
if [[ "$MODE" == "breach" ]]; then
  step "Phase 6/7: Rotating all encrypted credentials and revoking sessions (Breach Mode)"

  info "Running dry-run decryption verification across all encrypted records…"
  if ! docker compose run --rm -T --no-deps --entrypoint node forge-api \
    apps/api/dist/cli/rotate-encryption-key.js --dry-run; then
    die 5 "Key rotation dry-run failed! Previous ENCRYPTION_KEY retained in .env so no data is lost."
  fi

  info "Re-encrypting all database credentials with the new master ENCRYPTION_KEY…"
  if ! docker compose run --rm -T --no-deps --entrypoint node forge-api \
    apps/api/dist/cli/rotate-encryption-key.js; then
    die 5 "Live key rotation failed! Previous ENCRYPTION_KEY retained in .env so no data is lost."
  fi

  info "Revoking all existing refresh tokens and flushing Redis…"
  docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
    -c "TRUNCATE TABLE refresh_tokens;" >/dev/null
  docker compose exec -T redis redis-cli -a "$REDIS_PASSWORD" FLUSHALL >/dev/null 2>&1 || true

  # Remove old compromised key from .env and verify decryption works with ONLY the new key
  remove_env_key ENCRYPTION_PREVIOUS_KEYS .env
  if ! docker compose run --rm -T --no-deps --entrypoint node forge-api \
    apps/api/dist/cli/rotate-encryption-key.js --dry-run; then
    set_env_kv ENCRYPTION_PREVIOUS_KEYS "$INPUT_ENCRYPTION_KEY" .env
    die 5 "Post-rotation single-key verification failed! Restored ENCRYPTION_PREVIOUS_KEYS in .env."
  fi
  ok "All encrypted secrets rotated and old ENCRYPTION_KEY retired"
else
  step "Phase 6/7: Crash recovery mode — flushing stale Redis state"
  docker compose exec -T redis redis-cli -a "$REDIS_PASSWORD" FLUSHALL >/dev/null 2>&1 || true
  ok "Redis state reset cleanly for schedule rehydration"
fi

# ── Phase 7: Start Application Stack, Optional Nginx/TLS, & Verify Health ────
step "Phase 7/7: Starting Bedrock Forge services and verifying health"

docker compose up -d --force-recreate --remove-orphans forge-api forge-worker web

HEALTH_RETRIES="${RESTORE_HEALTH_RETRIES:-60}"
HEALTHY=false
until curl -sf http://127.0.0.1:3001/health >/dev/null 2>&1 \
   && curl -sf http://127.0.0.1:3002/ >/dev/null 2>&1 \
   && docker compose exec -T forge-worker node -e "const http=require('http'); const req=http.get('http://127.0.0.1:3001/worker/health',r=>{r.resume();process.exit(r.statusCode>=200&&r.statusCode<300?0:1);}); req.setTimeout(3000,()=>{req.destroy();process.exit(1);}); req.on('error',()=>process.exit(1));" >/dev/null 2>&1; do
  HEALTH_RETRIES=$((HEALTH_RETRIES - 1))
  if (( HEALTH_RETRIES <= 0 )); then
    break
  fi
  sleep 3
done

if curl -sf http://127.0.0.1:3001/health >/dev/null 2>&1 \
   && curl -sf http://127.0.0.1:3002/ >/dev/null 2>&1 \
   && docker compose exec -T forge-worker node -e "const http=require('http'); const req=http.get('http://127.0.0.1:3001/worker/health',r=>{r.resume();process.exit(r.statusCode>=200&&r.statusCode<300?0:1);}); req.setTimeout(3000,()=>{req.destroy();process.exit(1);}); req.on('error',()=>process.exit(1));" >/dev/null 2>&1; then
  HEALTHY=true
fi

if [[ "$HEALTHY" != "true" ]]; then
  echo "=== Recent forge-api / forge-worker logs ===" >&2
  docker compose logs --tail=80 forge-api forge-worker >&2 || true
  die 6 "Forge services did not report healthy within 180 seconds."
fi
ok "Forge API, Worker, Web, and BullMQ schedules are healthy"

if [[ "$SETUP_NGINX" == "true" && "${RESTORE_SKIP_HOST_BOOTSTRAP:-false}" != "true" ]]; then
  [[ "${EUID:-$(id -u)}" -eq 0 ]] || die 1 "--setup-nginx requires root privileges (sudo)."
  info "Configuring host Nginx reverse proxy for ${DOMAIN_HOST}…"
  NGINX_CONF="/etc/nginx/sites-available/bedrock-forge.conf"

  if [[ -n "$SSL_CERT_PATH" && -n "$SSL_KEY_PATH" ]]; then
    mkdir -p /etc/nginx/ssl/bedrock-forge
    chmod 700 /etc/nginx/ssl/bedrock-forge
    cp "$SSL_CERT_PATH" /etc/nginx/ssl/bedrock-forge/fullchain.pem
    cp "$SSL_KEY_PATH" /etc/nginx/ssl/bedrock-forge/privkey.pem
    chmod 600 /etc/nginx/ssl/bedrock-forge/fullchain.pem /etc/nginx/ssl/bedrock-forge/privkey.pem

    cat > "$NGINX_CONF" <<EOF
server {
    listen 80;
    server_name ${DOMAIN_HOST};
    return 301 https://\$host\$request_uri;
}

server {
    listen 443 ssl http2;
    server_name ${DOMAIN_HOST};
    server_tokens off;
    client_max_body_size 100M;

    ssl_certificate     /etc/nginx/ssl/bedrock-forge/fullchain.pem;
    ssl_certificate_key /etc/nginx/ssl/bedrock-forge/privkey.pem;
    ssl_protocols       TLSv1.2 TLSv1.3;

    location / {
        proxy_pass         http://127.0.0.1:3002;
        proxy_http_version 1.1;
        proxy_set_header   Host              \$host;
        proxy_set_header   X-Real-IP         \$remote_addr;
        proxy_set_header   X-Forwarded-For   \$proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto \$scheme;
    }

    location /socket.io/ {
        proxy_pass         http://127.0.0.1:3002;
        proxy_http_version 1.1;
        proxy_set_header   Upgrade           \$http_upgrade;
        proxy_set_header   Connection        "upgrade";
        proxy_set_header   Host              \$host;
        proxy_set_header   X-Real-IP         \$remote_addr;
        proxy_set_header   X-Forwarded-For   \$proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto \$scheme;
        proxy_read_timeout 86400s;
        proxy_send_timeout 86400s;
    }

    location /ws {
        proxy_pass         http://127.0.0.1:3002;
        proxy_http_version 1.1;
        proxy_set_header   Upgrade           \$http_upgrade;
        proxy_set_header   Connection        "upgrade";
        proxy_set_header   Host              \$host;
        proxy_set_header   X-Real-IP         \$remote_addr;
        proxy_set_header   X-Forwarded-For   \$proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto \$scheme;
        proxy_read_timeout 86400s;
        proxy_send_timeout 86400s;
    }
}
EOF
  else
    cat > "$NGINX_CONF" <<EOF
server {
    listen 80;
    server_name ${DOMAIN_HOST};
    server_tokens off;
    client_max_body_size 100M;

    location / {
        proxy_pass         http://127.0.0.1:3002;
        proxy_http_version 1.1;
        proxy_set_header   Host              \$host;
        proxy_set_header   X-Real-IP         \$remote_addr;
        proxy_set_header   X-Forwarded-For   \$proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto \$scheme;
    }

    location /socket.io/ {
        proxy_pass         http://127.0.0.1:3002;
        proxy_http_version 1.1;
        proxy_set_header   Upgrade           \$http_upgrade;
        proxy_set_header   Connection        "upgrade";
        proxy_set_header   Host              \$host;
        proxy_set_header   X-Real-IP         \$remote_addr;
        proxy_set_header   X-Forwarded-For   \$proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto \$scheme;
        proxy_read_timeout 86400s;
        proxy_send_timeout 86400s;
    }

    location /ws {
        proxy_pass         http://127.0.0.1:3002;
        proxy_http_version 1.1;
        proxy_set_header   Upgrade           \$http_upgrade;
        proxy_set_header   Connection        "upgrade";
        proxy_set_header   Host              \$host;
        proxy_set_header   X-Real-IP         \$remote_addr;
        proxy_set_header   X-Forwarded-For   \$proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto \$scheme;
        proxy_read_timeout 86400s;
        proxy_send_timeout 86400s;
    }
}
EOF
  fi

  ln -sfn "$NGINX_CONF" /etc/nginx/sites-enabled/bedrock-forge.conf
  rm -f /etc/nginx/sites-enabled/default
  nginx -t
  systemctl enable --now nginx >/dev/null 2>&1 || true
  systemctl reload nginx

  if [[ -n "$LETSENCRYPT_EMAIL" && -z "$SSL_CERT_PATH" ]]; then
    info "Requesting Let's Encrypt TLS certificate via Certbot…"
    if certbot --nginx -d "$DOMAIN_HOST" --non-interactive --agree-tos -m "$LETSENCRYPT_EMAIL" --redirect; then
      ok "Let's Encrypt TLS certificate installed"
    else
      warn "Certbot TLS issuance did not succeed yet (check DNS / Cloudflare proxy). HTTP proxy on port 80 is active."
    fi
  fi
  ok "Nginx reverse proxy configured for ${DOMAIN_HOST}"
fi

PUBLIC_IP="$(curl -4 -fsS --max-time 4 https://ifconfig.me 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}' || echo "unknown")"

echo ""
echo "╔════════════════════════════════════════════════════╗"
echo "║          Bedrock Forge Restore Completed           ║"
echo "╚════════════════════════════════════════════════════╝"
echo ""
ok "Platform URL   : ${DOMAIN}"
ok "Restore Mode   : ${MODE}"
ok "Backup Created : ${BUNDLE_CREATED_AT}"
ok "Image Tag      : ${RESOLVED_IMAGE_TAG}"
ok "Host Public IP : ${PUBLIC_IP}"
echo ""
info "Reminder: If managed WordPress servers restrict SSH port 22 by IP, allow ${PUBLIC_IP} in their firewall."

if [[ "$MODE" == "breach" ]]; then
  echo ""
  echo "========================================================================"
  echo "  SECURITY BREACH RECOVERY — IMMEDIATE MANDATORY TEAM ACTIONS"
  echo "========================================================================"
  echo "1. UPDATE BITWARDEN NOW with the newly rotated Master ENCRYPTION_KEY"
  echo "   (shown once below — the old key has been permanently retired):"
  echo ""
  echo "   ENCRYPTION_KEY=${NEW_BREACH_KEY}"
  echo ""
  echo "2. Rotate SSH keys in Forge (Settings / Servers) and remove the old"
  echo "   SSH public key from ~/.ssh/authorized_keys on all managed servers."
  echo "3. Re-authenticate Google Drive (Settings -> Google Drive) and rotate"
  echo "   GitHub, Cloudflare, PageSpeed, and notification webhook tokens."
  echo "4. Reset admin user passwords, review Users & Audit Logs, and trigger"
  echo "   a fresh System Backup immediately so Google Drive holds a bundle"
  echo "   encrypted under the new Master ENCRYPTION_KEY."
  echo "========================================================================"
  echo ""
fi
