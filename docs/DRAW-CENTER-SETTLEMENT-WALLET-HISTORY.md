# PLAN-B Draw Center, Settlement, Wallet History & Ticket Rotation

Status: implementation specification for `deploy/secure-single-instance-staging`.
This document is a target design, not a claim that the described features are already deployed.

## Product invariants

1. A draw is published once as an immutable, versioned record. Homepage, history, admin and account pages read the same official release API.
2. Tickets are permanently associated with the wallet address that paid, the draw round, the ticket payload and the odds/rules snapshot accepted at purchase time.
3. A released draw version and its audit evidence are append-only. Corrections create a new version that supersedes, but never overwrites, the original.
4. Settlement is server-side and idempotent. A round may be reconciled repeatedly, but a ticket can receive no more than one payout for a given settlement version; unique database constraints enforce this.
5. Wallet history is not a six-item data limit. Six is only the visible carousel window. All pages remain retrievable by cursor.
6. No real-money deposits, prizes or withdrawals are enabled by this specification. Continue testnet/simulated flows until compliance, payment and operational controls are separately approved.

## Draw release and approval lifecycle

States: `scheduled -> manifest_queued -> cryptographically_verified -> released -> locked -> reconciling -> reconciled -> settlement_pending -> settled`.

Before enqueue/release, validate:
- round identifier is canonical and maps to exactly one scheduled draw;
- six distinct main numbers and one distinct special number, each integer 1..49;
- signed manifest schema, project identifier, OWNER key fingerprint, signature, commitment and release timestamp;
- no prior active release for the round, unless an authorized correction workflow is used;
- OWNER role, fresh MFA/step-up authentication and, for release/correction, a separate approver where maker-checker is configured.

Persist each release as an immutable version with `round`, `version`, `main_numbers`, `special_number`, `commitment`, `manifest_hash`, `owner_signature_fingerprint`, `released_at`, `actor_id`, `approver_id`, `reason`, and audit metadata. The encrypted manifest and SoftHSM worker proof/reference are retained; private key material never leaves the HSM boundary. The worker must report durable storage and readiness; a transient local filesystem is not sufficient for production.

## Reconciliation and exactly-once settlement

A reconciliation job is created with a deterministic key `draw:{round}:release:{release_version}:rules:{rules_version}`.
Within a database transaction:
1. Lock the draw/reconciliation row and return the existing job if its idempotency key already exists.
2. Snapshot the immutable release version and eligible tickets for that round.
3. Process tickets in stable batches. Calculate main-number intersection and whether the ticket special number matches.
4. Apply versioned rules: first prize = six main numbers matched; second prize = five main numbers plus special number matched; all other combinations = no prize. Store the complete matched-number list, match counts, tier, rules version, odds snapshot and calculation trace for every ticket.
5. Insert settlement lines and ledger entries using unique keys. Commit the batch and checkpoint; retries resume safely.
6. Mark the reconciliation complete only when the eligible ticket count equals processed + explicitly excluded count. Only then may settlement be finalized.

Required unique constraints:
- `UNIQUE(round_id, release_version, rules_version)` on reconciliation jobs;
- `UNIQUE(reconciliation_id, ticket_id)` on ticket result rows;
- `UNIQUE(settlement_id, ticket_id, entry_type)` on payout ledger entries;
- `UNIQUE(chain_id, tx_hash, log_index)` or equivalent payment idempotency key for incoming payments.

Do not credit balances from browser code. Use an append-only double-entry ledger with a transaction and a unique idempotency key. A repeated callback returns the prior outcome and cannot create a second credit. Payout calculations use the odds/rules snapshot stored when the ticket was accepted, never current odds.

## Corrections

A correction is a new `draw_release_version`, not an UPDATE of the original numbers. Require:
- OWNER step-up authentication and a distinct authorized approver;
- mandatory reason, evidence/reference, old and new version hashes;
- impact preview listing affected tickets and already-issued ledger entries;
- explicit approval before the new version becomes current;
- a new reconciliation run tied to the new release version.

Previous result rows, settlement batches and ledger entries remain immutable. If the previous version already paid, create compensating/reversal or adjustment ledger entries linked to the prior entry; never delete or rewrite paid history. Freeze new payouts for the round while a correction is pending.

## Wallet ticket history and six-card rotation

Store tickets by normalized wallet address and immutable ticket ID. The wallet address is a public identifier, not proof of ownership; sensitive account actions still require wallet signature/session authorization. Keep payment verification, ticket creation and round/odds snapshot association in one transaction.

API contract:
- `GET /api/v1/wallet/tickets?wallet=0x...&cursor=...&limit=50` returns `items`, `nextCursor`, `totalCount`, and stable ordering by `created_at DESC, ticket_id DESC`.
- `GET /api/v1/wallet/tickets/:ticketId` returns the full ticket and its immutable result/settlement history after access authorization.
- Account summary may return counts and balances, but must not silently truncate ticket history.

UI behavior:
- Render at most six ticket groups/cards in the visible window.
- Next/previous rotation moves through all loaded items; when the end of the loaded page is reached, fetch the next cursor and continue.
- Provide current range and total count (for example, 7-12 / 83), direct page navigation, and a reduced-motion accessible manual control.
- Keep the selected wallet context stable. Reconnecting a different wallet switches to that wallet's history; it must not merge or erase the previous wallet's tickets.
- The backend is the source of truth. Browser storage/cache may accelerate rendering but is never the only copy.

## Database model (PostgreSQL target)

- `wallets(id, chain_id, address_normalized, created_at)` unique(chain_id, address_normalized)
- `draws(id, round, scheduled_at, state, current_release_version, created_at)` unique(round)
- `draw_release_versions(id, draw_id, version, numbers, commitment, manifest_hash, signature_fingerprint, released_at, actor_id, approver_id, reason, supersedes_version_id)` unique(draw_id, version)
- `tickets(id, wallet_id, draw_id, payment_id, main_numbers, special_number, odds_snapshot, rules_version, status, created_at)`
- `payments(id, chain_id, tx_hash, sender, receiver, amount, verified_at)` unique(chain_id, tx_hash)
- `reconciliation_jobs(id, draw_id, release_version, rules_version, idempotency_key, status, eligible_count, processed_count, started_at, completed_at)` unique(idempotency_key)
- `ticket_results(id, reconciliation_id, ticket_id, matched_main_numbers, main_match_count, special_matched, prize_tier, prize_amount, calculation_trace)` unique(reconciliation_id, ticket_id)
- `settlements(id, reconciliation_id, status, finalized_at)`
- `ledger_entries(id, wallet_id, ticket_id, settlement_id, entry_type, amount, currency, idempotency_key, reverses_entry_id, created_at)` unique(idempotency_key)
- `audit_events(id, actor_id, action, entity_type, entity_id, before_hash, after_hash, reason, request_id, created_at)`

Use foreign keys, CHECK constraints, integer/decimal-safe amounts (never floating point), transaction isolation/row locks, and database-backed job leases. Retain backups and test restore before enabling production.

## Rollout plan

Phase A — data durability: provision and review a persistent PostgreSQL service, add migrations, import existing JSON tickets/draws without deleting the source, verify counts and hashes, then switch reads/writes behind a feature flag.

Phase B — immutable release versions: formalize OWNER/approver permissions, release-version records, audit events, SoftHSM worker persistence/readiness and correction workflow.

Phase C — reconciliation: implement deterministic job queue, batched ticket comparison, immutable result rows, settlement ledger and duplicate-trigger/concurrent-worker tests.

Phase D — user center: API pagination, full wallet history, six-item rotating window, ticket detail and live result/settlement status.

Phase E — acceptance: tests for duplicate draw triggers, duplicate payment callbacks, two concurrent workers, worker crash/restart, correction before/after payout, large ticket volume, wallet switching, cursor pagination, and DB backup/restore.

Do not enable paid deposits, real-money prize credits or withdrawals until separate legal/compliance, KYC/AML, payment-provider, custody and security approvals are complete.
