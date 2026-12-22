# PLAN B remote synthetic end-to-end test

This manual workflow tests the live free Render staging API using **synthetic draw data only**. It does not move customer funds or use production signing keys.

## One-time GitHub Actions secrets

In the private repository, open **Settings → Secrets and variables → Actions** and add:

- `PLANB_ADMIN_TOKEN`: the current Render service's `PLANB_ADMIN_TOKEN` value.
- `PLANB_OWNER_PRIVATE_KEY_ARMORED`: the test-only OpenPGP private key that matches the OWNER public-key fingerprint pinned in Render.
- `PLANB_OWNER_PRIVATE_KEY_PASSPHRASE`: optional passphrase if that test key is encrypted.

Never commit these values or paste them into chat. The workflow does not print them and removes temporary key material at the end.

## Run

Open **Actions → PLAN B Remote Synthetic E2E → Run workflow**. The round ID may be left blank; the workflow generates a unique numeric ID. The workflow fetches the current RSA encryption public key from Render, creates and signs an encrypted synthetic draw, submits it to the live API, waits for the SoftHSM2 Worker to decrypt and release it, checks the commitment and numbers through the public read API, then confirms the completed record.

## What success proves

A successful run proves the remote API accepts the pinned OWNER signature, the encrypted envelope is decrypted by the deployed SoftHSM2 key, the Worker verifies and releases the synthetic draw, and the API independently verifies and records the completed result.

## Free-tier boundary

Render Free uses an ephemeral filesystem. Test queue/state/release files and the SoftHSM2 token may be recreated or lost after sleep, restart, or redeploy. Run only synthetic test data; this is not durable production custody or a real-value transaction.
