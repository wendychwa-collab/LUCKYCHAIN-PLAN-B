# Commercial Test Readiness — Execution Record

> Status: engineering work in progress. This document is not a release approval.

## Isolation and source of truth

- Integration branch: `deploy/secure-single-instance-staging`
- Integration branch HEAD inspected on 2026-12-24: `6da15be49c4bcb3f4b594249db71d9fbe097faac`
- Existing consolidation PR: #11, targeting `main`; its description explicitly requires feature work to target the integration branch first.
- This work is isolated on `feature/commercial-test-readiness`.
- No production branch, Render instance, live data, or administrator credentials were changed by creating this branch.

## Verified implementation gaps at branch start

### Ticket purchase
- The participant page holds one selection only (`mainNumbers` + `specialNumber`).
- The browser submits a fixed `0.0001 tBNB` transfer before the API checks the active draw and prize rule.
- The API accepts one ticket per transaction and requires the transaction value to equal exactly one ticket price.
- The API response creates one ticket after payment verification. There is no pre-payment quote/order reservation.
- This creates a material risk: a wallet transaction can succeed before the server rejects the ticket because no eligible draw or valid odds configuration exists.

### Persistence
- The API's PostgreSQL path stores a JSON application state and mirrors selected records into normalized tables inside a PostgreSQL transaction.
- Any multi-ticket change must preserve the payment-to-ticket relationship and the transaction's all-or-nothing behavior. A partial set of tickets must never be accepted for one payment.
- The current normalized ticket persistence uses one ticket row per ticket and payment transaction hash fields; uniqueness and migration constraints must be reviewed before multi-ticket writes are enabled.

### Owner access
- The newer `/api/v1/admin/*` session flow supports Owner checks and fresh MFA.
- Legacy management endpoints still call the bearer-token `adminAuthError` path. They must be inventoried and moved behind the same Owner/session/MFA policy before commercial acceptance.

### Draw worker and storage
- SoftHSM2 is documented as software emulation, not a physical HSM boundary.
- The existing Worker README documents local file-backed queue/release/state assumptions and explicitly warns about ephemeral Render storage.
- The staging service previously failed startup when the legacy JSON state file was missing. This fail-closed behavior must not be bypassed.
- Real old-instance token/key/admin-file export, checksum, encrypted archive, and independent restore evidence are still required before any old-instance replacement or restart.

### Database branches
- The previously inspected Neon main and QA branches had schema/data divergence.
- QA contained synthetic draw/ticket/ledger rows; those rows must not be copied into main as production data.
- The schema migration plan must be validated on QA, then compared against main without overwriting business data.

## Work executed on this branch

### Implemented in code (CI still pending)

- `apps/web/src/app/play/page.tsx`: added a multi-group order builder, group removal, 20-group cap, and one-transfer checkout for the order.
- `apps/api/src/server.mjs`: added `POST /api/v1/testnet/payments/quote`. It validates each group and binds a five-minute quote to the wallet, BNB Testnet, receiver, total wei, ticket groups, earliest scheduled draw, and the active prize-rule snapshot.
- `apps/api/src/server.mjs`: changed payment confirmation to require a valid unused quote, matching wallet, unexpired quote, and exact quoted on-chain value. It creates all ticket records in one application-state save and rejects transaction-hash replay.
- `apps/api/src/server.mjs`: removed the legacy static bearer-token admin authenticator. The legacy settings/draw mutation endpoints now require `authorizeAdminSession(... owner:true, requireFreshMfa:true)`.
- `apps/api/test/smoke.test.mjs`: added quote coverage for one and twenty groups, total wei arithmetic, maximum group count, malformed number selections, wrong chain, and bearer-token rejection. The smoke harness bootstraps a disposable Owner and verifies TOTP MFA.
- Root `README.md`: replaced the obsolete static-token/local-only description with the current testnet purchase, Owner/MFA, persistence, draw-security and acceptance boundaries.

### Follow-up hardening after the first green pipeline

- `apps/api/src/postgres-store.mjs`: payment transaction-hash replay now compares the existing payment's wallet, chain, total atomic amount, currency, quote ID, and complete ticket-ID set. A conflicting reuse throws inside the same DB transaction, preventing ticket rows from being partially persisted.
- `apps/api/migrations/006_unique_payment_quote.sql`: added a partial unique index so a non-null quote ID can fund only one payment. Migration 006 is applied to both Neon main and QA.
- Neon main and QA both report the same `draw_payments` indexes, including the unique quote index; schema comparison remains empty.
- `apps/api/src/postgres-store.mjs`: reconciliation now uses the rules version stored on each ticket rather than silently defaulting every historical ticket to the current rules version.
- `apps/api/test/settlement.test.mjs`: added exact atomic-integer payout multiplier and invalid-decimal tests.
- `apps/api/test/smoke.test.mjs`: added a local deterministic BNB Testnet JSON-RPC fixture and an end-to-end API test proving one two-ticket quote verifies as one payment creating two ticket IDs, with transaction replay rejected.
- `apps/web/src/app/play/page.tsx`: after MetaMask broadcasts the transfer, the UI retries only the two expected transient receipt states (not-yet-visible / awaiting one confirmation) before reporting failure, and keeps the transaction hash in the final error message.
- `.github/workflows/plan-b-ci.yml`: after all build, API smoke, SoftHSM integration and container build jobs pass, PR #12 now packages the exact PR-head source ZIP with a SHA-256 checksum as a 14-day Actions artifact. This is a review candidate, not an approved production release.

### CI feedback observed

- An early CI run exposed a quote test expecting the later draw rather than the earliest scheduled draw; the assertion was corrected to the actual selection rule.
- A subsequent CI run exposed an invalid `await` inside a non-async concurrent-test callback; the test was corrected to acquire the Owner cookie before starting concurrent requests.
- Current head is `2fd1419ea44d6eef26288580ab94ef6a03c1234c`. Its GitHub Actions run is queued; no green result is claimed yet.
- These changes have not been deployed to Render, and no real MetaMask/BNB Testnet payment has been made.

## Required implementation and acceptance gates

1. Multi-selection UI: support a bounded set of ticket groups (maximum 20), each with six unique main numbers and a distinct special number; show exact group count and total testnet price.
2. Pre-payment order quote: create a short-lived server-side quote binding wallet, Chain ID 97, receiver, unit price, group count, every number set, assigned draw, prize-rule version/snapshot, total wei, expiry, and one-time state.
3. Wallet payment: request one BNB Testnet transfer for the quote's exact total; never use floating-point arithmetic for wei.
4. Confirmation: verify quote ownership/expiry/unused state, transaction sender/receiver/value/chain/status/confirmations, and reject transaction-hash replay. Persist payment and all tickets atomically; one transaction must map to exactly the quoted ticket IDs.
5. Tests: quote expiry/replay, wrong wallet/network/receiver/value, malformed groups, 1 and maximum group count, RPC pending/failure, DB rollback, duplicate tx hash, and concurrent confirmations.
6. Owner: remove legacy bearer-token bypasses from all privileged mutation routes; require the unique Owner identity and fresh MFA for Owner-only actions.
7. Draw worker: test restart recovery, idempotency, signature/envelope tamper rejection, Taipei 21:00 release guard, and DB/API/Worker release consistency. Separately test a real SoftHSM backup and restore.
8. Ledger: verify immutable odds snapshots, release-version linkage, idempotent settlement, reversal/re-settlement, per-ticket multi-group settlement, and balanced ledger-to-balance reconciliation.
9. Neon: reconcile schema via reviewed migrations on QA, compare schema against main, preserve all existing data, and do not promote synthetic QA data.
10. Deployment: resolve Render's missing-legacy-state startup failure through a verified backup/restore migration, not by initializing empty state or bypassing the guard.
11. Release: only after all gates pass, publish a versioned README, test evidence, ZIP with SHA-256 via GitHub Release, and (if required) a container image via GHCR/GitHub Packages.

## Release decision

Not ready for commercial testing or release packaging until all gates above have evidence. CI green alone is not proof of deployed API health, real wallet payment, SoftHSM restore, or settlement correctness.
