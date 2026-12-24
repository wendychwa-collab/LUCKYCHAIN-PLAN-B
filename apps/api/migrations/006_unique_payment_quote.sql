-- A quote can be consumed by only one verified payment.
BEGIN;
CREATE UNIQUE INDEX IF NOT EXISTS draw_payments_quote_id_unique
  ON draw_payments(quote_id)
  WHERE quote_id IS NOT NULL;
INSERT INTO planb_schema_migrations(version)
VALUES ('006_unique_payment_quote.sql')
ON CONFLICT DO NOTHING;
COMMIT;
