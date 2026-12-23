-- Bind every encrypted SoftHSM archive to a deterministic per-file integrity manifest.
-- Additive only; existing backup rows remain untouched and are not restorable until manifested.
BEGIN;
ALTER TABLE softhsm_backup
  ADD COLUMN IF NOT EXISTS file_manifest JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE softhsm_backup
  ADD COLUMN IF NOT EXISTS manifest_version INTEGER NOT NULL DEFAULT 1;
COMMIT;
