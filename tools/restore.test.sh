#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP_DIR="$(mktemp -d)"
cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

assert_eq() {
  local actual="$1"
  local expected="$2"
  local msg="$3"
  if [[ "$actual" != "$expected" ]]; then
    echo "ASSERTION FAILED: $msg (expected '$expected', got '$actual')" >&2
    exit 1
  fi
}

assert_contains() {
  local haystack="$1"
  local needle="$2"
  local msg="$3"
  if [[ "$haystack" != *"$needle"* ]]; then
    echo "ASSERTION FAILED: $msg (missing '$needle')" >&2
    exit 1
  fi
}

assert_not_contains() {
  local haystack="$1"
  local needle="$2"
  local msg="$3"
  if [[ "$haystack" == *"$needle"* ]]; then
    echo "ASSERTION FAILED: $msg (unexpected '$needle')" >&2
    exit 1
  fi
}

# Set up isolated test workspace with mocked docker / rclone / curl
WORK="$TMP_DIR/work"
mkdir -p "$WORK/bin" "$WORK/state" "$WORK/bundles"
cp "$REPO_ROOT/restore.sh" "$REPO_ROOT/docker-compose.yml" "$REPO_ROOT/docker-compose.build.yml" "$REPO_ROOT/.env.example" "$WORK/"
chmod +x "$WORK/restore.sh"

# Valid 64-hex test key and its SHA-256 16-char prefix
TEST_KEY="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef" # gitleaks:allow
WRONG_KEY="ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff" # gitleaks:allow
TEST_FP="$(printf '%s' "$TEST_KEY" | sha256sum | awk '{print substr($1,1,16)}')"

# Build a realistic forge-system-bundle-v1 tar.gz archive
BUNDLE_SRC="$TMP_DIR/bundle_src"
mkdir -p "$BUNDLE_SRC"
cat > "$BUNDLE_SRC/manifest.json" <<EOF
{
  "format": "forge-system-bundle-v1",
  "createdAt": "2026-12-14T03:00:00.000Z",
  "imageTag": "abc1234",
  "encryptionKeyFingerprint": "${TEST_FP}",
  "includesRcloneConfig": true
}
EOF
printf 'PGDMP-MOCK-CUSTOM-DUMP' > "$BUNDLE_SRC/db.dump"
printf 'v1:mock:encrypted_rclone_payload' > "$BUNDLE_SRC/rclone.conf.enc"
VALID_BUNDLE="$WORK/bundles/forge-system-2026-12-14_03-00-00_deadbeef.tar.gz"
tar -czf "$VALID_BUNDLE" -C "$BUNDLE_SRC" .

# Mock curl (health checks + ifconfig.me)
cat > "$WORK/bin/curl" <<'EOF'
#!/usr/bin/env bash
if [[ "$*" == *"ifconfig.me"* ]]; then
  echo "203.0.113.50"
  exit 0
fi
if [[ "${MOCK_HEALTH_FAIL:-false}" == "true" ]]; then
  exit 1
fi
exit 0
EOF

# Mock rclone
cat > "$WORK/bin/rclone" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
echo "rclone $*" >> "$TEST_STATE_DIR/rclone.log"
case "$1" in
  lsl)
    echo "    1048576 2026-12-13 03:00:00.000000000 forge-system-2026-12-13_03-00-00_11111111.tar.gz"
    echo "    2097152 2026-12-14 03:00:00.000000000 forge-system-2026-12-14_03-00-00_deadbeef.tar.gz"
    ;;
  lsf)
    echo "forge-system-2026-12-13_03-00-00_11111111.tar.gz"
    echo "forge-system-2026-12-14_03-00-00_deadbeef.tar.gz"
    ;;
  copyto)
    dest="${@: -1}"
    cp "$MOCK_GDRIVE_BUNDLE" "$dest"
    ;;
esac
EOF

# Mock docker
cat > "$WORK/bin/docker" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
echo "docker $*" >> "$TEST_STATE_DIR/docker.log"
if [[ "$1" == "info" ]]; then
  exit 0
elif [[ "$1" == "pull" || "$1" == "tag" ]]; then
  exit 0
elif [[ "$1" == "image" && "$2" == "inspect" ]]; then
  exit 1
elif [[ "$1" == "compose" ]]; then
  shift
  if [[ "$1" == "version" ]]; then
    echo "Docker Compose version v2.29.0"
    exit 0
  elif [[ "$1" == "ps" ]]; then
    exit 0
  elif [[ "$1" == "exec" ]]; then
    # Drain stdin if pg_restore is reading dump
    if [[ "$*" == *"pg_restore"* ]]; then
      cat > "$TEST_STATE_DIR/restored_dump.bin"
    fi
    exit 0
  elif [[ "$1" == "run" ]]; then
    if [[ "$*" == *"rclone.conf"* ]]; then
      cat > "$TEST_STATE_DIR/rclone_enc_stdin.txt"
    fi
    if [[ "$*" == *"rotate-encryption-key.js"* ]]; then
      if [[ "${MOCK_ROTATE_FAIL:-false}" == "true" ]]; then
        exit 1
      fi
      echo "rotate $*" >> "$TEST_STATE_DIR/rotation.log"
    fi
    exit 0
  fi
fi
exit 0
EOF

chmod +x "$WORK/bin/"*

export PATH="$WORK/bin:$PATH"
export TEST_STATE_DIR="$WORK/state"
export MOCK_GDRIVE_BUNDLE="$VALID_BUNDLE"
export RESTORE_SKIP_HOST_BOOTSTRAP=true
export RESTORE_MIN_FREE_KB=1024
export RESTORE_LOCK_FILE="$TMP_DIR/restore.lock"

echo "=== Test 1: --help exits 0 and prints usage ==="
help_out="$("$WORK/restore.sh" --help)"
assert_contains "$help_out" "Bedrock Forge — Disaster Recovery" "help output"

echo "=== Test 2: --list-backups normalizes full Google Drive URL and lists archives ==="
RCONF="$TMP_DIR/rclone_list.conf"
printf '[gdrive]\ntype = drive\n' > "$RCONF"
list_out="$("$WORK/restore.sh" --gdrive-folder "https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrSt?usp=sharing" --rclone-conf "$RCONF" --list-backups)"
assert_contains "$list_out" "forge-system-2026-12-14_03-00-00_deadbeef.tar.gz" "list backups output"
assert_eq "$(test -f "$RCONF" && echo yes || echo no)" "yes" "--list-backups must not delete rclone.conf"

echo "=== Test 3: Missing or corrupted bundle exits with code 2 ==="
KEY_FILE="$TMP_DIR/key3.txt"
printf '%s\n' "$TEST_KEY" > "$KEY_FILE"
set +e
(cd "$WORK" && ./restore.sh --mode crash --domain https://forge.example.com --bundle "$TMP_DIR/nonexistent.tar.gz" --encryption-key-file "$KEY_FILE") >/dev/null 2>&1
rc=$?
set -e
assert_eq "$rc" "2" "missing bundle must exit 2"

echo "=== Test 4: Wrong ENCRYPTION_KEY fails fingerprint check with exit code 3 ==="
KEY_FILE="$TMP_DIR/key4.txt"
printf '%s\n' "$WRONG_KEY" > "$KEY_FILE"
set +e
(cd "$WORK" && ./restore.sh --mode crash --domain https://forge.example.com --bundle "$VALID_BUNDLE" --encryption-key-file "$KEY_FILE") >/dev/null 2>&1
rc=$?
set -e
assert_eq "$rc" "3" "fingerprint mismatch must exit 3"
assert_eq "$(test -f "$KEY_FILE" && echo yes || echo no)" "no" "temporary key file must be auto-cleaned on failure"

echo "=== Test 5: Standard crash recovery (--mode crash) via Google Drive --latest ==="
rm -f "$WORK/state/"*
KEY_FILE="$TMP_DIR/key5.txt"
RCONF5="$TMP_DIR/rclone5.conf"
printf 'ENCRYPTION_KEY=%s\n' "$TEST_KEY" > "$KEY_FILE"
printf '[gdrive]\ntype = drive\n' > "$RCONF5"

(cd "$WORK" && ./restore.sh \
  --mode crash \
  --domain https://forge.staging.ly/ \
  --gdrive-folder "https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrSt" \
  --rclone-conf "$RCONF5" \
  --latest \
  --encryption-key-file "$KEY_FILE" \
  --disable-ip-allowlist \
  --force) >/dev/null

env_content="$(cat "$WORK/.env")"
assert_contains "$env_content" "ENCRYPTION_KEY=${TEST_KEY}" "crash mode preserves ENCRYPTION_KEY"
assert_contains "$env_content" "CORS_ORIGIN=https://forge.staging.ly" "strips trailing slash on CORS_ORIGIN"
assert_contains "$env_content" "IMAGE_TAG=abc1234" "adopts manifest imageTag"
assert_contains "$env_content" "ENABLE_IP_ALLOWLIST=false" "honors --disable-ip-allowlist"
assert_not_contains "$env_content" "ENCRYPTION_PREVIOUS_KEYS=" "crash mode has no ENCRYPTION_PREVIOUS_KEYS"
assert_eq "$(cat "$WORK/state/restored_dump.bin")" "PGDMP-MOCK-CUSTOM-DUMP" "pg_restore received db.dump"
assert_eq "$(cat "$WORK/state/rclone_enc_stdin.txt")" "v1:mock:encrypted_rclone_payload" "rclone.conf.enc decrypted via container stdin"
assert_eq "$(test -f "$KEY_FILE" && echo yes || echo no)" "no" "key file auto-deleted"
assert_eq "$(test -f "$RCONF5" && echo yes || echo no)" "no" "rclone.conf auto-deleted"

echo "=== Test 6: Security breach recovery (--mode breach) rotates key & retires old key ==="
rm -f "$WORK/state/"*
KEY_FILE="$TMP_DIR/key6.txt"
printf '%s\n' "$TEST_KEY" > "$KEY_FILE"

breach_out="$(cd "$WORK" && ./restore.sh \
  --mode breach \
  --domain https://forge.staging.ly \
  --bundle "$VALID_BUNDLE" \
  --encryption-key-file "$KEY_FILE" \
  --force)"

env_breach="$(cat "$WORK/.env")"
assert_not_contains "$env_breach" "ENCRYPTION_KEY=${TEST_KEY}" "breach mode replaces old ENCRYPTION_KEY"
assert_not_contains "$env_breach" "ENCRYPTION_PREVIOUS_KEYS=" "breach mode retires ENCRYPTION_PREVIOUS_KEYS after rotation"
assert_contains "$breach_out" "SECURITY BREACH RECOVERY" "prints breach checklist and new key"
assert_eq "$(wc -l < "$WORK/state/rotation.log" | tr -d ' ')" "3" "runs pre-dry-run, live rotation, and post-removal dry-run"
assert_contains "$(cat "$WORK/state/docker.log")" "TRUNCATE TABLE refresh_tokens" "truncates refresh_tokens in breach mode"

echo "=== Test 7: Breach mode rotation failure exits 5 and preserves ENCRYPTION_PREVIOUS_KEYS ==="
KEY_FILE="$TMP_DIR/key7.txt"
printf '%s\n' "$TEST_KEY" > "$KEY_FILE"
set +e
(cd "$WORK" && MOCK_ROTATE_FAIL=true ./restore.sh \
  --mode breach \
  --domain https://forge.staging.ly \
  --bundle "$VALID_BUNDLE" \
  --encryption-key-file "$KEY_FILE" \
  --force) >/dev/null 2>&1
rc=$?
set -e
assert_eq "$rc" "5" "rotation failure must exit 5"
assert_contains "$(cat "$WORK/.env")" "ENCRYPTION_PREVIOUS_KEYS=${TEST_KEY}" "preserves ENCRYPTION_PREVIOUS_KEYS when rotation fails"

echo "ALL RESTORE SCRIPT CHECKS PASSED"
