# PLAN B key separation and owner recovery policy

Status: design requirement for the isolated test branch. This document does not provision or contain any real keys, PINs, recovery codes, or secrets.

## 1. Two independent key pairs

### OWNER signing identity
- OWNER signing private key: generated and held under OWNER control, offline when not signing. Never upload it to GitHub, the website, API, or the SoftHSM worker.
- OWNER signing public key: published to the worker and independent verifiers.
- Pin the expected full OWNER public-key fingerprint in trusted worker configuration. A public-key file alone is not a trust anchor.

### PLAN B decryption identity
- PLAN B RSA decryption private key: generated in the SoftHSM token and marked sensitive/non-extractable for this test.
- PLAN B RSA public key: exported for the offline draw-preparation tool to wrap each random AES-256-GCM content key.
- The matching private key unwraps the content key inside the worker after release policy checks.
- These keys are not an OWNER identity and must never be used to sign OWNER manifests.

## 2. Draw preparation and release
1. Offline tool validates six distinct main numbers and one distinct special number in the allowed range.
2. It creates a random AES-256-GCM content key and encrypts the draw payload.
3. It wraps the AES key using the pinned PLAN B encryption public key (RSA-OAEP-SHA-256).
4. OWNER signs the canonical manifest with the OWNER signing private key.
5. Only ciphertext, wrapped content key, signed metadata, releaseAt, and commitment are uploaded.
6. Worker verifies the pinned OWNER signature and manifest before release; after releaseAt it unwraps/decrypts and validates payload and commitment.
7. Public verification checks the OWNER signature and commitment independently.

## 3. Recovery must be designed before production
Security and recoverability are separate controls. Losing GitHub/Vercel/hosting MFA must not destroy cryptographic keys; losing a cryptographic key must not be "fixed" by resetting a website password.

Required controls:
- OWNER account access: configure at least two independent MFA methods where the provider supports them (for example, a primary authenticator/security key plus a separately stored backup security key), save provider-issued recovery codes offline, and maintain a verified recovery email. Never store recovery codes in this repository or in the same device as the authenticator.
- OWNER signing key: keep two encrypted offline backups in physically separate secure locations; protect them with a strong passphrase stored separately. Document a restore drill using a disposable test key before any production key is accepted.
- PLAN B decryption key: do not assume a non-extractable key can be restored from a file backup. Before production, define and test a controlled HSM backup/replication or key-rotation strategy. A second HSM/token may be provisioned as a separately controlled recovery target, but it must not silently share the same compromise domain.
- Key rotation: support versioned key IDs. New draws use the active encryption public key. Existing encrypted draws remain associated with the key ID that wrapped their AES key. Rotation must not delete old decryption capability until all relevant draws are safely released or deliberately re-encrypted.
- Recovery test: periodically prove that an authorized owner can restore account access and signing capability from the documented backups without exposing secrets to developers or uploading them to GitHub.
- Emergency access: use a documented, audited recovery procedure with explicit owner approval; no hidden master password, universal bypass, or single developer-only reset path.

## 4. Current test-stage boundaries
- Use disposable test OWNER keys and temporary SoftHSM tokens only.
- Do not use real OWNER keys, production draw data, paid services, or production hosting.
- SoftHSM2 is software emulation, not a physical HSM. Its timer is application logic, not a hardware-enforced time lock; host administrators may bypass the worker.
- Stage 1 is not accepted until the actual SoftHSM integration test completes successfully. Do not integrate the website API before that gate passes.
- This document is a design policy only; it does not claim that MFA recovery, HSM backup, key rotation, or production controls have been implemented or tested.
