-- A current draw pointer must reference a complete immutable release record,
-- not merely a candidate row in draw_release_versions.
BEGIN;

ALTER TABLE draw_rounds
  ADD CONSTRAINT draw_rounds_current_release_record_fk
  FOREIGN KEY (round_id, current_release_version)
  REFERENCES draw_release_records(round_id, version)
  DEFERRABLE INITIALLY DEFERRED;

COMMIT;
