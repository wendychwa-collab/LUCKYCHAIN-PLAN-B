-- Multi-ticket payments: one chain transaction may fund several ticket rows.
-- Preserve the transaction uniqueness at the payment level, not on each ticket.
BEGIN;

CREATE TABLE IF NOT EXISTS draw_payments (
  tx_hash TEXT PRIMARY KEY,
  wallet_address TEXT NOT NULL,
  chain_id BIGINT NOT NULL,
  amount_atomic NUMERIC(78,0) NOT NULL CHECK (amount_atomic >= 0),
  currency_code TEXT NOT NULL,
  quote_id TEXT,
  ticket_ids TEXT[] NOT NULL,
  verified_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS draw_payments_wallet_history
  ON draw_payments(lower(wallet_address), created_at DESC);

ALTER TABLE draw_tickets
  DROP CONSTRAINT IF EXISTS draw_tickets_payment_tx_hash_key;

CREATE INDEX IF NOT EXISTS draw_tickets_payment_tx_hash
  ON draw_tickets(payment_tx_hash);

COMMIT;
