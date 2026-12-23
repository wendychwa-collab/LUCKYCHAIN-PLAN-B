# Free PostgreSQL staging and durable draw operations

## Selected provider: Neon Free

Use a separate Neon project for PLAN B staging. The Render API is in Singapore, so create the Neon project in AWS Asia Pacific (Singapore), region ID `aws-ap-southeast-1`, to keep the database close to the API. Neon fixes the project region at creation, so choose it carefully. The current Neon Free plan is $0/month with no time limit and no credit card requirement. Its documented limits are:

- 1 GB PostgreSQL storage per project
- 100 compute-unit hours per project per month
- 5 GB public egress per project per month
- Scale-to-zero after 5 minutes idle
- Up to 6 hours of point-in-time restore history (up to 1 GB of changes)
- One manual snapshot
- No scheduled daily backups on Free

These are staging/test limits, not a production availability guarantee. Do not upgrade automatically. If a limit is reached, stop writes and preserve the data until the owner decides what to do.

## Render environment secrets

Set these on the PLAN B API service only:

- `DATABASE_URL`: Neon PostgreSQL connection string (use the pooled connection string; keep it secret).
- `PLANB_REQUIRE_POSTGRES=true`: fail closed rather than silently falling back to ephemeral JSON.
- `SOFTHSM_BACKUP_KEY`: 64 hexadecimal characters (32 random bytes). Generate once and keep it as a Render secret. Never commit it or send it in chat.

The API and SoftHSM worker share this database. They use PostgreSQL advisory locks, transactions, unique constraints, and immutable release/reconciliation/ledger rows.

## Startup and migration sequence

1. The API/worker initializes the PostgreSQL connection with TLS.
2. SQL migrations run in filename order and are recorded in `planb_schema_migrations`.
3. If the database has no application state, the API imports the existing JSON state once and stores its exact source text, SHA-256 digest, and record counts in `planb_legacy_state_imports`. If the legacy JSON file is missing, startup fails closed; it must not create a blank state unless an operator deliberately sets `PLANB_ALLOW_EMPTY_STATE_INIT=true` for a brand-new empty environment.
4. Existing local queue files and released draw files are verified and copied into durable PostgreSQL records.
5. The encrypted backup archive includes the SoftHSM token directory, configuration, public keys, `plan-b.json`, `admin-auth.json`, and any existing queue, released-draw, and audit files. It is encrypted with AES-256-GCM using `SOFTHSM_BACKUP_KEY` and stored in `softhsm_backup`. Both application state files are required before a new archive can replace the previous backup.
6. On an ephemeral restart, the encrypted archive is authenticated, its SHA-256 digest is checked, and the required key and application-state files are restored before the worker starts. If the backup is missing or authentication fails, startup stops; it must not silently generate a replacement key or blank administrator state. New SoftHSM key generation requires the explicit fresh-install-only flag `PLANB_ALLOW_NEW_SOFTHSM_KEY_INIT=true`; it must remain unset for migration of an existing instance.

## Durable data model

- `planb_app_state`: application state and legacy-compatible read model
- `draw_rounds`, `draw_release_versions`: immutable version chain for published results
- `draw_manifest_queue`, `draw_release_records`: durable encrypted queue and released result records
- `draw_tickets`: unique payment transaction, wallet, round, selected numbers, and purchase-time rule snapshot
- `ticket_reconciliations`: unique idempotency key per ticket/release/rules version
- `prize_rule_versions`: immutable payout multiplier versions
- `prize_ledger_entries`: append-only testnet ledger credits and correction reversals
- `draw_correction_requests`, `draw_correction_events`: immutable correction reason and lifecycle
- `planb_audit_log`: durable API operation audit records

## Payout semantics

The current implementation supports an OWNER-configured formula of stake atomic units multiplied by the first- or second-prize multiplier, rounded half-up to the nearest atomic unit. The multiplier values are not pre-filled or guessed. A rule version must be saved before persistent-mode betting is enabled. Each ticket stores the active rule version and exact multiplier snapshot at purchase time. Later rule changes do not change earlier tickets.

Credits are recorded in the testnet prize ledger only. They are not automatic blockchain transfers or withdrawals. A corrected draw creates a new immutable release version; earlier reconciliations remain, and any earlier ledger credit is reversed by a compensating ledger entry before the new version's result is credited.

## Migration safety

- Never delete or overwrite the original JSON file during import.
- The exact legacy JSON is retained in PostgreSQL with its SHA-256 digest and record counts.
- Existing tickets without a provable round remain unbound; never guess their round.
- Old tickets without a payout rule snapshot remain marked as unavailable for payout calculation.
- Do not enable production funds or withdrawals from this staging configuration.

## Render Free scheduling limitation

The database is persistent, but the current Render Free web service is not an always-on worker. Render may spin a free web service down after 15 minutes without inbound traffic, and its local filesystem is ephemeral. The encrypted SoftHSM backup above protects the key across restarts, but a sleeping service cannot execute the 21:00 release while it is asleep.

For staging-only scheduled draws, configure a free external daily HTTP ping to the API `/health` endpoint at approximately 20:55 Asia/Taipei. This wakes the service before the 21:00 release and the child SoftHSM worker can process the queue. This is a best-effort free workaround, not an uptime guarantee; Render can restart or suspend free services. Do not use this configuration for real-money or production draws.
