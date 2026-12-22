# PLAN B isolated crypto worker

This package implements the test-only OWNER-signed release worker for LUCKYCHAIN-PLAN-B. It is integrated with the PLAN B API through a shared local queue and release directory. Do not use real OWNER private keys or production draw data in this test setup.

## Release and key-handling flow

1. The OWNER signs a manifest with an OpenPGP signing key. The API and Worker verify the detached signature against a pinned public-key fingerprint.
2. The browser/API client encrypts the draw payload with AES-256-GCM. The random content key is wrapped using RSA-OAEP with SHA-256 and the public key exported from the token.
3. The RSA private key is generated inside the SoftHSM token and provisioned as sensitive/non-extractable. Only the public key is exported.
4. The Worker verifies the OWNER signature and waits until the signed `releaseAt` timestamp.
5. The token performs the RSA private operation using `CKM_RSA_X_509`. The Worker then decodes the RSA-OAEP-SHA256 encoded block in process memory, uses the recovered content key to decrypt AES-256-GCM, validates the draw and checks the SHA-256 commitment.
6. The Worker writes the released record. The API independently verifies the OWNER signature and commitment before exposing completed results.

### Why OAEP decoding is performed in the Worker

SoftHSM 2.6.1 rejects the `CKM_RSA_PKCS_OAEP` mechanism parameter structure used by the PKCS#11 OAEP interface. The compatibility path therefore keeps the RSA private-key operation inside the token but performs the OAEP-SHA256 mask/unmask and padding validation in the Worker process. The private key is never exported. This is a compatibility strategy for the test token; it is not a claim that SoftHSM provides a hardware security boundary.

For production hardware, verify the vendor's PKCS#11 support and security requirements. If the production HSM supports native RSA-OAEP-SHA256, prefer native OAEP inside that HSM and run a separate hardware-backed integration test.

## SoftHSM limitations

SoftHSM2 is software emulation. Token files and PINs reside on the same host; a host administrator or compromised host can potentially copy token files, read the PIN, or control the Worker. This is an integration and workflow test, not hardware-backed key protection.

The API uses local file-backed queue/release/state storage and is designed for one API/Worker instance with persistent storage. It does not yet provide distributed locking, a durable transactional queue, automatic crash recovery, production identity/session management, rate limiting, full audit retention, or a reviewed disaster-recovery process.

## Local test

From the repository root:

```bash
npm install
npm test -w @luckychain/plan-b-api
npm test -w @luckychain/plan-b-crypto-worker
npm run test:softhsm -w @luckychain/plan-b-api
cd apps/crypto-worker
npm run test:softhsm
```

The API integration test creates disposable test keys and a temporary SoftHSM token, starts the API-managed Worker, submits an OWNER-signed encrypted draw, waits for the scheduled release, and verifies that the API only reports completion after checking the released record. The independent Worker test also verifies the HSM operation and release file.

Test PINs and generated keys are disposable. Never reuse them.

## Required runtime configuration

- `START_CRYPTO_WORKER=true`
- `PLANB_ADMIN_TOKEN`: test-only API write gate (at least 32 random bytes outside CI)
- `OWNER_PUBLIC_KEY_FILE` and `OWNER_PUBLIC_KEY_FINGERPRINT`
- `DRAW_ENCRYPTION_PUBLIC_KEY_FILE`
- `PKCS11_MODULE`, `SOFTHSM2_CONF`, `SOFTHSM_PIN`
- `PKCS11_TOKEN_LABEL`, `PKCS11_KEY_LABEL`
- `QUEUE_DIR`, `RELEASED_DIR`, `PLANB_DATA_FILE`

Never commit `.env`, token files, PINs, private keys, real draw data, or production release records.
