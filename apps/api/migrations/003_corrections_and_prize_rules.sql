-- Append-only correction workflow and versioned payout rule snapshots.
BEGIN;

ALTER TABLE draw_manifest_queue
  ADD COLUMN IF NOT EXISTS release_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE draw_manifest_queue DROP CONSTRAINT IF EXISTS draw_manifest_queue_pkey;
ALTER TABLE draw_manifest_queue
  ADD CONSTRAINT draw_manifest_queue_pkey PRIMARY KEY (round_id, release_version);
CREATE INDEX IF NOT EXISTS draw_manifest_queue_pending
  ON draw_manifest_queue(status, queued_at);

DO $constraints$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'draw_release_versions_supersedes_fk') THEN
    ALTER TABLE draw_release_versions
      ADD CONSTRAINT draw_release_versions_supersedes_fk
      FOREIGN KEY (round_id, supersedes_version)
      REFERENCES draw_release_versions(round_id, version)
      DEFERRABLE INITIALLY DEFERRED;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'draw_release_versions_supersedes_sequence') THEN
    ALTER TABLE draw_release_versions
      ADD CONSTRAINT draw_release_versions_supersedes_sequence
      CHECK (
        (version = 1 AND supersedes_version IS NULL)
        OR (version > 1 AND supersedes_version = version - 1)
      );
  END IF;
END;
$constraints$;

CREATE TABLE IF NOT EXISTS prize_rule_versions (
  id UUID PRIMARY KEY,
  version INTEGER NOT NULL UNIQUE CHECK (version > 0),
  effective_at TIMESTAMPTZ NOT NULL,
  rule_payload JSONB NOT NULL,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS prize_rule_versions_immutable ON prize_rule_versions;
CREATE TRIGGER prize_rule_versions_immutable
BEFORE UPDATE OR DELETE ON prize_rule_versions
FOR EACH ROW EXECUTE FUNCTION planb_reject_immutable_mutation();

ALTER TABLE draw_tickets
  ADD COLUMN IF NOT EXISTS prize_rule_version INTEGER
  REFERENCES prize_rule_versions(version);

ALTER TABLE ticket_reconciliations
  ADD COLUMN IF NOT EXISTS prize_rule_version INTEGER
  REFERENCES prize_rule_versions(version);

CREATE TABLE IF NOT EXISTS draw_correction_requests (
  id UUID PRIMARY KEY,
  round_id TEXT NOT NULL REFERENCES draw_rounds(round_id),
  from_version INTEGER NOT NULL,
  to_version INTEGER NOT NULL,
  reason TEXT NOT NULL,
  manifest_digest TEXT NOT NULL,
  manifest JSONB NOT NULL,
  requested_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (round_id, to_version),
  CHECK (to_version = from_version + 1)
);
DROP TRIGGER IF EXISTS draw_correction_requests_immutable ON draw_correction_requests;
CREATE TRIGGER draw_correction_requests_immutable
BEFORE UPDATE OR DELETE ON draw_correction_requests
FOR EACH ROW EXECUTE FUNCTION planb_reject_immutable_mutation();

CREATE TABLE IF NOT EXISTS draw_correction_events (
  id UUID PRIMARY KEY,
  request_id UUID NOT NULL REFERENCES draw_correction_requests(id),
  event_type TEXT NOT NULL CHECK (event_type IN ('submitted','queued','released','reconciled','rejected')),
  actor_id TEXT NOT NULL,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (request_id, event_type)
);
DROP TRIGGER IF EXISTS draw_correction_events_immutable ON draw_correction_events;
CREATE TRIGGER draw_correction_events_immutable
BEFORE UPDATE OR DELETE ON draw_correction_events
FOR EACH ROW EXECUTE FUNCTION planb_reject_immutable_mutation();

COMMIT;
