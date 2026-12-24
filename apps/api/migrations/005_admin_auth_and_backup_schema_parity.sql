-- Bring the admin-auth and backup metadata schema forward consistently.
-- Existing rows are preserved; no QA synthetic business data is copied to main.
BEGIN;

CREATE TABLE IF NOT EXISTS planb_admin_accounts (
  admin_id UUID PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  must_change_password BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS planb_admin_audit_events (
  event_id UUID PRIMARY KEY,
  actor_admin_id UUID,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS planb_admin_auth_meta (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  owner_admin_id UUID,
  prize_pool JSONB NOT NULL DEFAULT '{"mode":"manual","snapshots":[],"walletAddress":""}'::jsonb,
  revision BIGINT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS planb_admin_auth_state (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  state JSONB NOT NULL,
  source_sha256 TEXT,
  revision BIGINT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS planb_admin_mfa_factors (
  factor_id UUID PRIMARY KEY,
  admin_id UUID NOT NULL,
  factor_kind TEXT NOT NULL CHECK (factor_kind = 'totp'),
  label TEXT NOT NULL,
  secret_ciphertext TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  verified_at TIMESTAMPTZ,
  last_used_step BIGINT NOT NULL DEFAULT -1
);

CREATE TABLE IF NOT EXISTS planb_admin_recovery_codes (
  recovery_code_id UUID PRIMARY KEY,
  admin_id UUID NOT NULL,
  code_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  used_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS planb_admin_roles (
  admin_id UUID NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','system_admin','draw_operator','special_custodian','security_auditor')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (admin_id, role)
);

CREATE TABLE IF NOT EXISTS planb_admin_sessions (
  session_id UUID PRIMARY KEY,
  admin_id UUID NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  mfa_verified_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS planb_admin_audit_events_created
  ON planb_admin_audit_events(created_at DESC);
CREATE INDEX IF NOT EXISTS planb_admin_mfa_factors_admin
  ON planb_admin_mfa_factors(admin_id);
CREATE INDEX IF NOT EXISTS planb_admin_sessions_admin_expiry
  ON planb_admin_sessions(admin_id, expires_at DESC);

DO $constraints$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'planb_admin_audit_events_actor_admin_id_fkey') THEN
    ALTER TABLE planb_admin_audit_events ADD CONSTRAINT planb_admin_audit_events_actor_admin_id_fkey
      FOREIGN KEY (actor_admin_id) REFERENCES planb_admin_accounts(admin_id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'planb_admin_auth_meta_owner_admin_id_fkey') THEN
    ALTER TABLE planb_admin_auth_meta ADD CONSTRAINT planb_admin_auth_meta_owner_admin_id_fkey
      FOREIGN KEY (owner_admin_id) REFERENCES planb_admin_accounts(admin_id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'planb_admin_mfa_factors_admin_id_fkey') THEN
    ALTER TABLE planb_admin_mfa_factors ADD CONSTRAINT planb_admin_mfa_factors_admin_id_fkey
      FOREIGN KEY (admin_id) REFERENCES planb_admin_accounts(admin_id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'planb_admin_recovery_codes_admin_id_fkey') THEN
    ALTER TABLE planb_admin_recovery_codes ADD CONSTRAINT planb_admin_recovery_codes_admin_id_fkey
      FOREIGN KEY (admin_id) REFERENCES planb_admin_accounts(admin_id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'planb_admin_roles_admin_id_fkey') THEN
    ALTER TABLE planb_admin_roles ADD CONSTRAINT planb_admin_roles_admin_id_fkey
      FOREIGN KEY (admin_id) REFERENCES planb_admin_accounts(admin_id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'planb_admin_sessions_admin_id_fkey') THEN
    ALTER TABLE planb_admin_sessions ADD CONSTRAINT planb_admin_sessions_admin_id_fkey
      FOREIGN KEY (admin_id) REFERENCES planb_admin_accounts(admin_id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'draw_rounds_current_release_record_fk') THEN
    ALTER TABLE draw_rounds ADD CONSTRAINT draw_rounds_current_release_record_fk
      FOREIGN KEY (round_id, current_release_version)
      REFERENCES draw_release_records(round_id, version)
      DEFERRABLE INITIALLY DEFERRED;
  END IF;
END;
$constraints$;

ALTER TABLE softhsm_backup
  ADD COLUMN IF NOT EXISTS file_manifest JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS manifest_version INTEGER NOT NULL DEFAULT 1;

COMMIT;
