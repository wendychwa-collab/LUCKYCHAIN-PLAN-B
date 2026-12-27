-- PLAN B durable draw/settlement schema.
-- Apply only after an approved PostgreSQL instance is configured and a verified
-- JSON snapshot backup has been taken. This migration does not import or delete
-- existing JSON records.

BEGIN;

CREATE TABLE IF NOT EXISTS draw_rounds (
  round_id TEXT PRIMARY KEY,
  scheduled_at TIMESTAMPTZ NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('scheduled','released','reconciling','settled','correction_pending')),
  current_release_version INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION planb_valid_number_set(input_numbers SMALLINT[], expected_count INTEGER)
RETURNS BOOLEAN
LANGUAGE SQL
IMMUTABLE
AS $fn$
  SELECT COALESCE(
    cardinality(input_numbers) = expected_count
    AND (SELECT count(DISTINCT number) = expected_count AND min(number) >= 1 AND max(number) <= 49 FROM unnest(input_numbers) AS item(number)),
    FALSE
  );
$fn$;

CREATE OR REPLACE FUNCTION planb_reject_immutable_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $trigger$
BEGIN
  RAISE EXCEPTION 'Rows in % are immutable; insert a correction or compensating entry instead', TG_TABLE_NAME;
END;
$trigger$;

-- Each published release is append-only. A correction inserts version N+1;
-- it never overwrites the earlier published numbers.
CREATE TABLE IF NOT EXISTS draw_release_versions (
  id UUID PRIMARY KEY,
  round_id TEXT NOT NULL REFERENCES draw_rounds(round_id),
  version INTEGER NOT NULL CHECK (version > 0),
  supersedes_version INTEGER,
  manifest_digest TEXT NOT NULL,
  owner_signature_fingerprint TEXT NOT NULL,
  main_numbers SMALLINT[] NOT NULL,
  special_number SMALLINT NOT NULL,
  released_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (round_id, version),
  UNIQUE (id, round_id),
  CHECK (planb_valid_number_set(main_numbers, 6)),
  CHECK (special_number BETWEEN 1 AND 49 AND NOT (special_number = ANY(main_numbers)))
);

CREATE UNIQUE INDEX IF NOT EXISTS draw_release_one_initial_version
  ON draw_release_versions(round_id) WHERE version = 1;

DROP TRIGGER IF EXISTS draw_release_versions_immutable ON draw_release_versions;
CREATE TRIGGER draw_release_versions_immutable
BEFORE UPDATE OR DELETE ON draw_release_versions
FOR EACH ROW EXECUTE FUNCTION planb_reject_immutable_mutation();

CREATE TABLE IF NOT EXISTS draw_audit_events (
  id UUID PRIMARY KEY,
  round_id TEXT NOT NULL REFERENCES draw_rounds(round_id),
  release_version INTEGER,
  actor_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  reason TEXT,
  request_id TEXT,
  payload_digest TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS draw_audit_events_immutable ON draw_audit_events;
CREATE TRIGGER draw_audit_events_immutable
BEFORE UPDATE OR DELETE ON draw_audit_events
FOR EACH ROW EXECUTE FUNCTION planb_reject_immutable_mutation();

-- Ticket rows are the durable source for a customer's full history.
CREATE TABLE IF NOT EXISTS draw_tickets (
  ticket_id TEXT PRIMARY KEY,
  wallet_address TEXT NOT NULL,
  round_id TEXT REFERENCES draw_rounds(round_id),
  main_numbers SMALLINT[] NOT NULL,
  special_number SMALLINT NOT NULL,
  stake_atomic NUMERIC(78,0) NOT NULL CHECK (stake_atomic >= 0),
  currency_code TEXT NOT NULL,
  odds_snapshot JSONB NOT NULL,
  rules_version TEXT NOT NULL,
  payment_tx_hash TEXT NOT NULL UNIQUE,
  payment_chain_id BIGINT NOT NULL,
  payment_verified_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (planb_valid_number_set(main_numbers, 6)),
  CHECK (special_number BETWEEN 1 AND 49 AND NOT (special_number = ANY(main_numbers)))
);

CREATE INDEX IF NOT EXISTS draw_tickets_wallet_history
  ON draw_tickets(lower(wallet_address), created_at DESC, ticket_id DESC);
CREATE INDEX IF NOT EXISTS draw_tickets_round
  ON draw_tickets(round_id, created_at, ticket_id);

CREATE TABLE IF NOT EXISTS ticket_reconciliations (
  id UUID PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES draw_tickets(ticket_id),
  round_id TEXT NOT NULL,
  release_id UUID NOT NULL,
  release_version INTEGER NOT NULL,
  rules_version TEXT NOT NULL,
  matched_main_numbers SMALLINT[] NOT NULL,
  special_matched BOOLEAN NOT NULL,
  prize_level TEXT NOT NULL CHECK (prize_level IN ('FIRST','SECOND','NONE')),
  idempotency_key TEXT NOT NULL UNIQUE,
  reconciled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (release_id, round_id) REFERENCES draw_release_versions(id, round_id),
  UNIQUE (ticket_id, release_id)
);

-- Monetary movements are append-only. Corrections use compensating entries.
CREATE TABLE IF NOT EXISTS prize_ledger_entries (
  id UUID PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES draw_tickets(ticket_id),
  reconciliation_id UUID NOT NULL REFERENCES ticket_reconciliations(id),
  entry_type TEXT NOT NULL CHECK (entry_type IN ('PRIZE_CREDIT','REVERSAL','ADJUSTMENT')),
  amount_atomic NUMERIC(78,0) NOT NULL,
  currency_code TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  reverses_entry_id UUID REFERENCES prize_ledger_entries(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS ticket_reconciliations_immutable ON ticket_reconciliations;
CREATE TRIGGER ticket_reconciliations_immutable
BEFORE UPDATE OR DELETE ON ticket_reconciliations
FOR EACH ROW EXECUTE FUNCTION planb_reject_immutable_mutation();

DROP TRIGGER IF EXISTS prize_ledger_entries_immutable ON prize_ledger_entries;
CREATE TRIGGER prize_ledger_entries_immutable
BEFORE UPDATE OR DELETE ON prize_ledger_entries
FOR EACH ROW EXECUTE FUNCTION planb_reject_immutable_mutation();

CREATE INDEX IF NOT EXISTS prize_ledger_ticket_history
  ON prize_ledger_entries(ticket_id, created_at, id);
CREATE UNIQUE INDEX IF NOT EXISTS prize_ledger_reversal_once
  ON prize_ledger_entries(reverses_entry_id)
  WHERE reverses_entry_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS draw_reconciliation_jobs (
  id UUID PRIMARY KEY,
  round_id TEXT NOT NULL REFERENCES draw_rounds(round_id),
  release_version INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','running','completed','failed')),
  cursor_ticket_id TEXT,
  processed_count BIGINT NOT NULL DEFAULT 0,
  winning_count BIGINT NOT NULL DEFAULT 0,
  error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (round_id, release_version)
);

COMMIT;
