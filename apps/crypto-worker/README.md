# PLAN B isolated crypto worker (free local test)

This package is an isolated development/test worker for LUCKYCHAIN PLAN B. It is not production HSM infrastructure and must not receive the real OWNER private key.

## Security model

- OWNER signs the manifest with an OWNER OpenPGP signing key. The worker pins both the OWNER public key and its full fingerprint; replacing the public-key file without changing the pinned fingerprint is rejected.
- The draw envelope uses hybrid encryption: a random AES-256-GCM content key encrypts the draw payload; the content key is wrapped with the SoftHSM RSA public key using RSA-OAEP/SHA-256.
- The matching RSA private key is generated inside the SoftHSM token and is marked sensitive/non-extractable by the provisioning procedure.
- The worker verifies the OWNER detached signature before considering release time, then decrypts only after the signed releaseAt time, validates seven distinct numbers, and verifies the SHA-256 commitment.
- The worker writes released results to a local output directory. It does not expose a public HTTP decrypt endpoint and is not yet connected to the existing API.

## Important limitations

SoftHSM2 is software emulation. Its token files and PIN are on the same host, so a host administrator or compromised host can potentially copy token files, read the PIN, or control the worker. This is a workflow and API-separation test, not a hardware-backed security boundary.

The current repository legacy API still accepts plaintext draws and has no OWNER authentication. Do not expose that API/admin publicly or treat this worker as integrated until a separate hardening change is reviewed and tested.

## Free local setup

Run the worker unit tests and the full SoftHSM integration test from this package directory:

```bash
npm install --workspaces=false
npm test
npm run test:softhsm
```

The integration test creates a disposable OWNER key, a temporary SoftHSM token, a signed encrypted draw, verifies that no output exists before the scheduled release time, then checks the released numbers, OWNER signature, and SHA-256 commitment. It removes the temporary test directory after completion. The test PINs are disposable constants used only inside the isolated test process; never reuse them.


Requires Node.js 20+, Docker or a Linux host, and SoftHSM2/OpenSC packages. All components are free/open source. The worker itself makes no paid cloud calls.

1. Install SoftHSM2 and OpenSC (softhsm2-util and pkcs11-tool).
2. Create a local token and generate a non-extractable RSA key pair using scripts/provision-softhsm.sh.
3. Export only the token public key for OWNER-side encryption.
4. Place the OWNER public signing key at OWNER_PUBLIC_KEY_FILE and set OWNER_PUBLIC_KEY_FINGERPRINT to its full hexadecimal fingerprint. The worker refuses to run signature verification without the pin.
5. Put signed manifest JSON files into QUEUE_DIR; the worker ignores them until signed releaseAt.
6. Read released result JSON files from RELEASED_DIR.

Never commit .env, token files, PINs, private keys, real draw data, or released production results.
