# PLAN B API configuration

The API and managed crypto Worker must run in the **same service/container** because they share local queue and release directories. Use one instance with persistent storage for this test implementation.

## Required environment

- `PORT` (default `4000`)
- `CORS_ORIGIN`: exact website origin, including scheme and port
- `PLANB_ADMIN_TOKEN`: at least 32 random bytes; the API rejects shorter values
- `START_CRYPTO_WORKER=true`
- `PLANB_DATA_FILE` (default `./data/plan-b.json`)
- `QUEUE_DIR` and `RELEASED_DIR`
- `OWNER_PUBLIC_KEY_FILE` and `OWNER_PUBLIC_KEY_FINGERPRINT`
- `DRAW_ENCRYPTION_PUBLIC_KEY_FILE`
- `PKCS11_MODULE`, `SOFTHSM2_CONF`, `SOFTHSM_PIN`
- `PKCS11_TOKEN_LABEL` and `PKCS11_KEY_LABEL`

Use `apps/api/.env.example` as the complete variable template. Never commit real tokens, PINs, private keys, token files, or draw data.

## API behavior

- Public reads: `GET /health`, `GET /api/settings`, `GET /api/draws`, `GET /api/draws/next`, and `GET /api/crypto/public-key`.
- Administrative writes require `Authorization: Bearer <PLANB_ADMIN_TOKEN>`.
- `POST /api/draws` accepts only an OWNER-signed encrypted manifest; plaintext draw submissions are rejected.
- Completion is derived from a Worker release record that the API independently verifies. The optional admin completion endpoint also refuses to mark a draw complete until that verification succeeds.
- Request bodies are limited to 1 MiB.
- The API reports the Worker as running only after the Worker confirms that its SoftHSM token session is open.

## Validation

From the repository root:

```bash
npm install
npm test -w @luckychain/plan-b-api
npm run test:softhsm -w @luckychain/plan-b-api
``

## Limitations before production

SoftHSM2 is software emulation, not a physical HSM. The current API uses file-backed state and queue storage and is designed for a single instance. The Worker has bounded retry backoff and can recover the queue marker if a process stops after writing a release file, but there is not yet a distributed lock, durable transactional queue, production identity/session system, rate limiting, full audit retention, automated process supervisor, or reviewed disaster-recovery process.

Do not expose this test service publicly or use production OWNER keys until the full security and operational review is complete.


## BNB Testnet ticket payments (test-only)

- The only accepted network is BNB Smart Chain Testnet, Chain ID `97`.
- One complete ticket (six distinct main numbers plus one different special number) costs exactly `100000000000000` wei (`0.0001 tBNB`).
- Configure `PLANB_TESTNET_PAYMENT_ADDRESS` to a dedicated testnet receiving address and `PLANB_TESTNET_RPC_URL` to a BNB Testnet RPC endpoint. Do not configure a mainnet address or RPC endpoint.
- `GET /api/v1/testnet/payments/config` publishes the testnet chain ID, exact unit price, and receiving address.
- `POST /api/v1/testnet/payments/verify` independently checks the RPC chain ID, transaction sender, recipient, exact value, successful receipt, and at least one block confirmation. A transaction hash can only be used once.
- This endpoint is a test implementation backed by the existing JSON state file. It is not a production payment ledger or custody system. On ephemeral hosting, records can be lost on restart/redeploy; do not use it for real funds.
- Never use BNB Mainnet (Chain ID `56`) or real BNB for testing.
