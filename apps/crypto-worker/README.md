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

The API uses PostgreSQL-backed application state and durable draw queue/release records when DATABASE_URL is configured. The Worker still consumes filesystem queue/release artifacts and is designed for one active Worker unless distributed coordination is added. A restart-recovery test covers a committed release whose queue marker was not finalized; this is not a multi-worker guarantee. Admin sessions are currently stored in a separate `admin-auth.json` file and must be placed on persistent storage and included in encrypted backups. The admin-auth tables in Neon are schema-aligned but are not yet the active admin-auth persistence adapter.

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

## Encrypted backup and restore

The backup utility uses a dedicated PostgreSQL connection that reads or updates only the `softhsm_backup` singleton; it does not initialize migrations or rewrite application state. It stores an AES-256-GCM encrypted archive in that table. It includes the SoftHSM token, SoftHSM configuration, key directory, application JSON state, Owner/admin-auth state, and any present queue/release/audit files. The archive SHA-256, key fingerprint, file manifest, and manifest version are recorded alongside the ciphertext.

Only run `save` after the source instance's required files are accessible and a consistent snapshot can be taken. The utility intentionally refuses to create a partial backup when required files are missing.

```bash
SOFTHSM_BACKUP_KEY='<32-byte-hex-secret-from-secret-manager>' \
  node apps/crypto-worker/scripts/softhsm-backup.mjs save /var/data
```

Restore only into a new, empty, isolated recovery directory. The script refuses to overwrite any existing token, key, state, queue, release, or audit path. It verifies the configured backup-key fingerprint, AES-GCM authentication tag, archive SHA-256, and the restored file manifest before returning success.

```bash
SOFTHSM_BACKUP_KEY='<same-32-byte-hex-secret-from-secret-manager>' \
  node apps/crypto-worker/scripts/softhsm-backup.mjs restore /mnt/planb-recovery
```

A successful script exit is not by itself a disaster-recovery acceptance. Independently verify the restored token can perform the required private-key operation, the OWNER public-key fingerprint matches, admin login/MFA works, the queue is recoverable, and API/Worker release records agree. Never restore over the old live instance.

## Required runtime configuration

- `START_CRYPTO_WORKER=true`
- `PLANB_OWNER_USERNAME`, `PLANB_OWNER_INITIAL_PASSWORD`, and `PLANB_ADMIN_ENCRYPTION_KEY` for one-time Owner bootstrap and encrypted MFA secrets. After bootstrap, privileged APIs require the unique Owner session and fresh TOTP MFA; the static bearer-token bypass has been removed.
- `OWNER_PUBLIC_KEY_FILE` and `OWNER_PUBLIC_KEY_FINGERPRINT`
- `DRAW_ENCRYPTION_PUBLIC_KEY_FILE`
- `PKCS11_MODULE`, `SOFTHSM2_CONF`, `SOFTHSM_PIN`
- `PKCS11_TOKEN_LABEL`, `PKCS11_KEY_LABEL`
- `QUEUE_DIR`, `RELEASED_DIR`, `PLANB_DATA_FILE`

Never commit `.env`, token files, PINs, private keys, real draw data, or production release records.


## Admin draw release workflow (test staging)

The admin UI accepts only a signed encrypted manifest JSON. It never accepts plaintext draw numbers. All legacy draw mutation endpoints also require the unique Owner session and fresh MFA; a static API token is not accepted.

1. Retrieve the current RSA draw-encryption public key from `GET /api/v1/draws/encryption-key` and save its `publicKeyPem` value as `draw-encryption-public.pem`.
2. On an offline computer, create a local `draw.json` file containing the six main numbers and one special number:
   ```json
   {
     "round": "2026122301",
     "mainNumbers": [3, 8, 14, 22, 31, 46],
     "specialNumber": 19
   }
   ```
   The values above are examples only. Do not use example numbers for a real draw.
3. Use the OWNER PGP private key that matches the pinned server OWNER public-key fingerprint. Keep this private key offline.
4. Generate the encrypted manifest. Pass the Taipei draw date (YYYY-MM-DD); the script pins it to 21:00:00 Asia/Taipei:
   ```bash
   OWNER_PRIVATE_KEY_PASSPHRASE='your-local-passphrase' node apps/crypto-worker/scripts/prepare-draw.mjs draw.json draw-encryption-public.pem owner-private.asc 2026-12-23 draw-manifest.json
   ```
5. Sign in as the unique Owner, complete a fresh MFA verification, open `/admin/draws`, and upload `draw-manifest.json`.
6. The API verifies the pinned OWNER signature, encrypted envelope, round uniqueness and 21:00 Taipei release time. The worker then uses the SoftHSM-held RSA private key to unwrap the content key, decrypt AES-256-GCM, validate the seven distinct numbers and verify the SHA-256 commitment.
7. The public draw API exposes the verified result only after release. The homepage 2D five-element draw stage reveals the six main numbers sequentially and the special number last.

**Encryption clarification:** this is a hybrid encrypted envelope (RSA-OAEP-SHA256 + AES-256-GCM) with an OpenPGP detached OWNER signature. It is not a raw PGP-encrypted text file. The SoftHSM token protects the RSA private-key object; SoftHSM is a software emulator, not a physical hardware security module.

**Staging limitation:** the current Render Free service has ephemeral storage. SoftHSM token files, queue and released records can be lost or regenerated after a restart/redeploy. Do not use actual draw data or rely on a scheduled release until persistent storage is enabled and the deployed worker reports healthy.
