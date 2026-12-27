-- PostgreSQL-backed application state and durable SoftHSM hand-off.
-- This migration is additive. It does not delete or rewrite legacy JSON files.
BEGIN;

CREATE TABLE IF NOT EXISTS planb_schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS planb_app_state (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  state JSONB NOT NULL,
  revision BIGINT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS planb_legacy_state_imports (
  id BIGSERIAL PRIMARY KEY,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sha256 TEXT NOT NULL UNIQUE,
  raw_text TEXT NOT NULL,
  record_counts JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS draw_manifest_queue (
  round_id TEXT PRIMARY KEY REFERENCES draw_rounds(round_id),
  manifest JSONB NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','released','rejected')),
  queued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  released_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS draw_release_records (
  round_id TEXT NOT NULL REFERENCES draw_rounds(round_id),
  version INTEGER NOT NULL CHECK (version > 0),
  release_record JSONB NOT NULL,
  released_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (round_id, version)
);

CREATE TABLE IF NOT EXISTS planb_audit_log (
  id BIGSERIAL PRIMARY KEY,
  event JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS planb_audit_log_created_at ON planb_audit_log(created_at DESC);

CREATE OR REPLACE FUNCTION planb_reject_manifest_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $manifest$
BEGIN
  IF NEW.manifest IS DISTINCT FROM OLD.manifest THEN
    RAISE EXCEPTION 'Queued draw manifest is immutable';
  END IF;
  RETURN NEW;
END;
$manifest$;

DROP TRIGGER IF EXISTS draw_manifest_queue_manifest_immutable ON draw_manifest_queue;
CREATE TRIGGER draw_manifest_queue_manifest_immutable
BEFORE UPDATE OF manifest ON draw_manifest_queue
FOR EACH ROW EXECUTE FUNCTION planb_reject_manifest_mutation();

DROP TRIGGER IF EXISTS draw_release_records_immutable ON draw_release_records;
CREATE TRIGGER draw_release_records_immutable
BEFORE UPDATE OR DELETE ON draw_release_records
FOR EACH ROW EXECUTE FUNCTION planb_reject_immutable_mutation();

COMMIT;

-- Encrypted SoftHSM token backup for ephemeral free compute instances.
CREATE TABLE IF NOT EXISTS softhsm_backup (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  ciphertext BYTEA NOT NULL,
  iv BYTEA NOT NULL,
  auth_tag BYTEA NOT NULL,
  key_fingerprint TEXT NOT NULL,
  archive_sha256 TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);


DROP TRIGGER IF EXISTS planb_audit_log_immutable ON planb_audit_log;
CREATE TRIGGER planb_audit_log_immutable
BEFORE UPDATE OR DELETE ON planb_audit_log
FOR EACH ROW EXECUTE FUNCTION planb_reject_immutable_mutation();

DROP TRIGGER IF EXISTS planb_legacy_state_imports_immutable ON planb_legacy_state_imports;
CREATE TRIGGER planb_legacy_state_imports_immutable
BEFORE UPDATE OR DELETE ON planb_legacy_state_imports
FOR EACH ROW EXECUTE FUNCTION planb_reject_immutable_mutation();
