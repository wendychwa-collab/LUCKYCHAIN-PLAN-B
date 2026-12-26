#!/usr/bin/env bash
set -euo pipefail
umask 077

DATA_DIR="${PLANB_PERSISTENT_DIR:-/var/data}"
KEYS_DIR="$DATA_DIR/keys"
TOKEN_DIR="$DATA_DIR/tokens"
CONF_DIR="$DATA_DIR/softhsm"
mkdir -p "$DATA_DIR" "$KEYS_DIR" "$TOKEN_DIR" "$CONF_DIR"

export SOFTHSM2_CONF="$CONF_DIR/softhsm2.conf"
export TOKEN_DIR CONF_DIR KEYS_DIR
export PKCS11_MODULE="${PKCS11_MODULE:-/usr/lib/softhsm/libsofthsm2.so}"
export PKCS11_TOKEN_LABEL="${PKCS11_TOKEN_LABEL:-planb-staging}"
export PKCS11_KEY_LABEL="${PKCS11_KEY_LABEL:-planb-draw-decrypt}"
export PKCS11_KEY_ID="${PKCS11_KEY_ID:-01}"
export SOFTHSM_PIN="${SOFTHSM_PIN:?SOFTHSM_PIN must be configured as a Render secret}"
export SOFTHSM_SO_PIN="${SOFTHSM_SO_PIN:?SOFTHSM_SO_PIN must be configured as a Render secret}"
: "${OWNER_PUBLIC_KEY_ARMORED:?OWNER_PUBLIC_KEY_ARMORED must contain the OWNER public key}"
: "${OWNER_PUBLIC_KEY_FINGERPRINT:?OWNER_PUBLIC_KEY_FINGERPRINT must be configured}"
: "${CORS_ORIGIN:?CORS_ORIGIN must be set to the exact website origin}"

if [[ -n "${OWNER_PUBLIC_KEY_ARMORED:-}" ]]; then
  printf '%s\n' "$OWNER_PUBLIC_KEY_ARMORED" > "$KEYS_DIR/owner-public.asc"
  chmod 600 "$KEYS_DIR/owner-public.asc"
fi

export OWNER_PUBLIC_KEY_FILE="$KEYS_DIR/owner-public.asc"
export DRAW_ENCRYPTION_PUBLIC_KEY_FILE="$KEYS_DIR/draw-encryption-public.pem"
export PLANB_DATA_FILE="$DATA_DIR/plan-b.json"
export QUEUE_DIR="$DATA_DIR/queue"
export RELEASED_DIR="$DATA_DIR/released"
export AUDIT_LOG_FILE="$DATA_DIR/audit.ndjson"
export START_CRYPTO_WORKER=true
export PORT="${PORT:-4000}"

if [[ -n "${DATABASE_URL:-}" ]]; then
  : "${SOFTHSM_BACKUP_KEY:?SOFTHSM_BACKUP_KEY must be a 32-byte hex secret when PostgreSQL is enabled}"
  if [[ -s "$KEYS_DIR/draw-encryption-public.pem" && -s "$DATA_DIR/plan-b.json" && -s "$DATA_DIR/admin-auth.json" && -d "$TOKEN_DIR" ]] && find "$TOKEN_DIR" -type f -print -quit | grep -q .; then
    node /app/apps/crypto-worker/scripts/softhsm-backup.mjs save "$DATA_DIR"
  else
    RESTORE_RESULT="$(node /app/apps/crypto-worker/scripts/softhsm-backup.mjs restore "$DATA_DIR")"
    if [[ "$RESTORE_RESULT" == *"RESTORED=0"* ]]; then
      if [[ "${PLANB_ALLOW_NEW_SOFTHSM_KEY_INIT:-false}" != "true" ]]; then
        echo "FATAL: no authenticated SoftHSM backup exists; refusing to generate a replacement key." >&2
        echo "Only a deliberately brand-new environment may set PLANB_ALLOW_NEW_SOFTHSM_KEY_INIT=true." >&2
        exit 1
      fi
      (
        cd /app/apps/crypto-worker
        TOKEN_DIR="$TOKEN_DIR" CONF_DIR="$CONF_DIR" KEYS_DIR="$KEYS_DIR" \
          PKCS11_MODULE="$PKCS11_MODULE" PKCS11_TOKEN_LABEL="$PKCS11_TOKEN_LABEL" \
          PKCS11_KEY_LABEL="$PKCS11_KEY_LABEL" PKCS11_KEY_ID="$PKCS11_KEY_ID" \
          bash ./scripts/provision-softhsm.sh
      )
      node /app/apps/crypto-worker/scripts/softhsm-backup.mjs save "$DATA_DIR"
    fi
  fi
else
  if [[ ! -s "$KEYS_DIR/draw-encryption-public.pem" ]]; then
    (
      cd /app/apps/crypto-worker
      TOKEN_DIR="$TOKEN_DIR" CONF_DIR="$CONF_DIR" KEYS_DIR="$KEYS_DIR" \
        PKCS11_MODULE="$PKCS11_MODULE" PKCS11_TOKEN_LABEL="$PKCS11_TOKEN_LABEL" \
        PKCS11_KEY_LABEL="$PKCS11_KEY_LABEL" PKCS11_KEY_ID="$PKCS11_KEY_ID" \
        bash ./scripts/provision-softhsm.sh
    )
  fi
fi

exec "$@"
