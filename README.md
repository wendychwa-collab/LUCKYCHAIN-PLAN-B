# LUCKYCHAIN PLAN B

A testnet-only lottery application prototype. This repository is a development/staging project, not a production-ready wagering service.

## Product scope

- Participant center with 1–20 ticket groups per order.
- BNB Testnet payments only (Chain ID 97); each ticket group costs 0.0001 tBNB.
- Pre-payment server quote locks the wallet, receiver, amount, ticket selections, assigned draw, prize-rule snapshot, and expiry.
- One confirmed chain transaction creates the quoted ticket groups together.
- Draw results are submitted as OWNER-signed encrypted manifests and released by the Worker after the scheduled time.
- Admin identity is session-based with unique Owner checks and TOTP MFA. Static bearer-token access is not an administrative authentication mechanism.
- Settlement uses immutable draw/rule versions and idempotency keys; commercial reconciliation still requires dedicated staging evidence.

## Purchase flow

1. The participant chooses up to 20 groups. Each group must contain six unique main numbers and one different special number in the 1–49 range.
2. The browser requests `POST /api/v1/testnet/payments/quote` before opening the wallet confirmation.
3. The API binds the quote to the connected wallet, Chain ID 97, configured receiver, unit price, total wei, every ticket group, the earliest scheduled draw, the active prize-rule snapshot, and a five-minute expiry.
4. The wallet sends one BNB Testnet transfer for the exact quoted amount.
5. The browser submits the quote ID and transaction hash to `POST /api/v1/testnet/payments/verify`.
6. The API checks the quote's wallet, expiry and one-time state; verifies the chain, sender, receiver, exact amount, successful receipt and block confirmation; rejects reused transaction hashes; then saves the payment and all ticket rows together.
7. A failed confirmation does not mean the transaction was reversed. Keep the transaction hash and do not pay again until its status is investigated.

The server uses integer wei arithmetic. The browser's formatted total is display-only. The API remains authoritative for all payment checks.

## Draw security

- The draw API accepts encrypted manifests with a detached OWNER OpenPGP signature and pinned public-key fingerprint.
- The Worker validates the signed manifest, decrypts through the configured PKCS#11/SoftHSM path, checks the commitment, and writes a release record.
- Release time is interpreted in Asia/Taipei (GMT+8), at 21:00.
- SoftHSM2 is software emulation, not a physical HSM or a certified hardware security boundary.
- A successful CI test is not evidence that a real SoftHSM token backup has been restored or that a live worker has released a draw.

## Owner and admin access

- Legacy mutation routes (`PUT /api/settings`, `POST /api/draws`, and `POST /api/draws/:round/complete`) require the same unique Owner session and fresh MFA check as the newer admin API.
- Static `PLANB_ADMIN_TOKEN` authorization has been removed from the API code path.
- Bootstrap, password rotation, TOTP enrollment, recovery codes, and session management are handled by `apps/api/src/admin-auth.mjs`.
- Configure a strong `PLANB_ADMIN_ENCRYPTION_KEY` and persistent storage for the admin-auth state. Losing that file without a verified backup can lock out the Owner.

## Persistence and deployment

- PostgreSQL is the required durable storage path for staging. The app-state JSON document and normalized draw/ticket/ledger records are saved through the Postgres store.
- The API deliberately refuses to initialize an empty PostgreSQL state if the expected legacy JSON file is missing, unless an operator explicitly configures a brand-new empty staging environment. Do not set that override to bypass recovery of an existing instance.
- Queue, release artifacts, SoftHSM token material, admin-auth state, and audit files must live on persistent storage and be included in an encrypted, checksummed backup plan.
- Do not restart, replace, or cut over the existing service until its original state and key material have been exported, SHA-256 verified, encrypted and restored into an isolated recovery target.

## Local development

Requirements: Node.js 20+ and npm.

```bash
npm install
npm test -w @luckychain/plan-b-api
npm test -w @luckychain/plan-b-crypto-worker
npm run build -w @luckychain/web
```

For SoftHSM integration tests, follow `apps/crypto-worker/README.md` and `apps/api/README.md`. These tests require a disposable test token and must not use production key material.

## Environment configuration

Use the example files and deployment-specific secret manager:

- `apps/api/.env.example`
- `apps/web/.env.example`
- `apps/web/.env.local.example`

Never commit private keys, seed phrases, passwords, database URLs, session secrets, PGP private keys, SoftHSM token backups, or real draw source material.

## Acceptance status

The multi-ticket quote-and-confirm flow and legacy Owner/MFA guard changes are under review in [PR #12](https://github.com/wendychwa-collab/LUCKYCHAIN-PLAN-B/pull/12). The PR is a draft. It still requires passing CI, real BNB Testnet wallet verification, SoftHSM backup/restore and Worker recovery tests, ledger reconciliation, Neon schema parity review, and successful staging deployment. This README is not a commercial release approval.
