# LUCKYCHAIN PLAN B

An isolated manual-draw test project. This phase uses an OWNER-signed encrypted release flow and does not publish results on-chain.

## Current flow

1. OWNER decrypts the source PGP message locally in the browser. The PGP private key and passphrase are not sent to the API.
2. The browser encrypts the draw payload with AES-256-GCM, wraps the content key with the token's RSA public key, and signs the manifest with the OWNER OpenPGP key.
3. The API requires a strong `PLANB_ADMIN_TOKEN`, verifies the OWNER signature against a pinned fingerprint, and stores only the encrypted manifest in the queue.
4. The API starts the Worker as a child process. The Worker reports ready only after it has logged into the configured PKCS#11 token and found the private key.
5. After the signed release time, the Worker performs the RSA private operation inside the token, decrypts and validates the payload, verifies the commitment, and writes a release record.
6. The API independently verifies the OWNER signature and commitment before reporting completed results.

## Test scope and limitations

- SoftHSM2 is software emulation, not a physical HSM.
- The SoftHSM compatibility path performs the RSA private operation inside the token and OAEP-SHA256 decoding in the Worker process.
- API state, queue, and release records use local file storage. Run one API/Worker instance with persistent storage.
- This phase does not use Remix, Solidity deployment, wallet connection, chain transactions, or transaction hashes.
- The frontend animation requires an open browser session; the API/Worker release flow itself runs server-side.
- The static admin token is a test gate, not production identity/session management.

Do not expose this test service publicly or use production OWNER keys or draw data.

## Local development

1. Install Node.js 20 or newer.
2. Install root workspaces with `npm install`.
3. Configure the API using `apps/api/.env.example` as a reference.
4. Configure the web app's `NEXT_PUBLIC_PLAN_B_API_URL` to point at the API.
5. Install SoftHSM2 and OpenSC, provision a disposable token, and configure the OWNER public key and fingerprint.
6. Start API and web services in separate terminals, or use the documented workspace scripts.

## Validation

```bash
npm test -w @luckychain/plan-b-api
npm test -w @luckychain/plan-b-crypto-worker
npm run test:softhsm -w @luckychain/plan-b-api
cd apps/crypto-worker && npm run test:softhsm
npm run build -w @luckychain/web
``

See `apps/api/README.md` and `apps/crypto-worker/README.md` for configuration and security details.
