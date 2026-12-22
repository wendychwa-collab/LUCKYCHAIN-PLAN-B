#!/usr/bin/env bash
set -euo pipefail
umask 077

: "${SOFTHSM_PIN:?Set SOFTHSM_PIN in your local shell}"
: "${SOFTHSM_SO_PIN:?Set SOFTHSM_SO_PIN in your local shell}"
TOKEN_DIR="${TOKEN_DIR:-$(pwd)/softhsm/tokens}"
CONF_DIR="${CONF_DIR:-$(pwd)/softhsm}"
MODULE="${PKCS11_MODULE:-/usr/lib/softhsm/libsofthsm2.so}"
KEYS_DIR="${KEYS_DIR:-$(pwd)/keys}"
TOKEN_LABEL="${PKCS11_TOKEN_LABEL:-planb-test}"
KEY_LABEL="${PKCS11_KEY_LABEL:-planb-draw-decrypt}"
KEY_ID="${PKCS11_KEY_ID:-01}"

mkdir -p "$TOKEN_DIR" "$CONF_DIR" "$KEYS_DIR"
cat > "$CONF_DIR/softhsm2.conf" <<EOF
directories.tokendir = $TOKEN_DIR
objectstore.backend = file
log.level = ERROR
slots.removable = false
EOF
export SOFTHSM2_CONF="$CONF_DIR/softhsm2.conf"

if softhsm2-util --show-slots | grep -q "Label: *$TOKEN_LABEL"; then
  echo "Token label already exists; refusing to overwrite it."
  exit 1
fi

softhsm2-util --init-token --free --label "$TOKEN_LABEL" --so-pin "$SOFTHSM_SO_PIN" --pin "$SOFTHSM_PIN"
pkcs11-tool --module "$MODULE" --token-label "$TOKEN_LABEL" --login --pin "$SOFTHSM_PIN" \
  --keypairgen --key-type rsa:3072 --id "$KEY_ID" --label "$KEY_LABEL" --usage-decrypt --sensitive

OBJECTS="$(pkcs11-tool --module "$MODULE" --token-label "$TOKEN_LABEL" --login --pin "$SOFTHSM_PIN" --list-objects)"
printf "%s\n" "$OBJECTS"
if ! printf "%s\n" "$OBJECTS" | grep -qi "never extractable" || ! printf "%s\n" "$OBJECTS" | grep -qi "always sensitive"; then
  echo "The private key is not confirmed sensitive and non-extractable; refusing to continue."
  exit 1
fi

pkcs11-tool --module "$MODULE" --token-label "$TOKEN_LABEL" --login --pin "$SOFTHSM_PIN" \
  --read-object --type pubkey --id "$KEY_ID" --output-file "$KEYS_DIR/draw-encryption-public.der"
openssl pkey -pubin -inform DER -in "$KEYS_DIR/draw-encryption-public.der" \
  -out "$KEYS_DIR/draw-encryption-public.pem"

echo "SoftHSM test token and RSA key created. Only the public key was exported."
echo "Keep the token directory and PIN local; never commit them."
