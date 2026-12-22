# PLAN B API + SoftHSM test setup

This integration is intended for an isolated test service. Do not expose it publicly or use production draw keys until the security review is complete.

## Required process layout

Run the API and its managed crypto worker in the **same service/container**. They share the queue and release directories on the local filesystem. Do not split them across separate hosts unless a durable shared queue/storage adapter is implemented.

Set:

- `START_CRYPTO_WORKER=true`
- `PLANB_ADMIN_TOKEN`: long random owner-only API token (at least 32 random bytes)
- `OWNER_PUBLIC_KEY_FILE`: path to the OWNER OpenPGP public key
- `OWNER_PUBLIC_KEY_FINGERPRINT`: exact pinned fingerprint for that key
- `DRAW_ENCRYPTION_PUBLIC_KEY_FILE`: path to the RSA public key exported from the SoftHSM token
- `PKCS11_MODULE`: SoftHSM PKCS#11 library path (commonly `/usr/lib/softhsm/libsofthsm2.so`)
- `SOFTHSM2_CONF`: SoftHSM configuration file path
- `SOFTHSM_PIN`: token user PIN
- `PKCS11_TOKEN_LABEL`: exact token label
- `PKCS11_KEY_LABEL`: exact private-key label
- `CORS_ORIGIN`: exact website origin, including scheme and port

Optional path overrides:

- `QUEUE_DIR` (default `./data/queue`)
- `RELEASED_DIR` (default `./data/released`)
- `PLANB_DATA_FILE` (default `./data/plan-b.json`)

The OWNER public key must match the private PGP key entered in the browser console. The RSA public key must be the public half of the non-extractable RSA keypair generated inside the configured SoftHSM token.

## Test commands

From the repository root:

```bash
npm install
npm test -w @luckychain/plan-b-api
npm test -w @luckychain/plan-b-crypto-worker
npm run test:softhsm -w @luckychain/plan-b-api
cd apps/crypto-worker
npm run test:softhsm
```

The API end-to-end test provisions a disposable SoftHSM token, signs/encrypts a test draw, starts the API-managed worker, and waits for the API to verify the released result.

## Important limitations

- SoftHSM2 is a software token, not a physical HSM.
- The API uses local JSON state and requires a single instance plus persistent storage for meaningful testing.
- The API token is a basic test gate, not a complete production identity/session system.
- A persistent disk and backups are required; ephemeral container storage loses queued and released records.
- The worker currently has no distributed lock or automatic crash-restart supervisor. Keep one API/worker instance during this test.
- Public deployment still needs a full authorization model, rate limiting, audit trails, durable transactional storage, operational monitoring, and a reviewed recovery procedure.
