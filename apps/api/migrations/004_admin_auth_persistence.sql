-- Additive, non-destructive schema for durable administrator identity.
-- Legacy admin-auth.json is intentionally NOT imported or removed by this migration.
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

CREATE TABLE IF NOT EXISTS planb_admin_roles (
  admin_id UUID NOT NULL REFERENCES planb_admin_accounts(admin_id) ON DELETE RESTRICT,
  role TEXT NOT NULL CHECK (role IN ('owner','system_admin','draw_operator','special_custodian','security_auditor')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (admin_id, role)
);

CREATE TABLE IF NOT EXISTS planb_admin_mfa_factors (
  factor_id UUID PRIMARY KEY,
  admin_id UUID NOT NULL REFERENCES planb_admin_accounts(admin_id) ON DELETE RESTRICT,
  factor_kind TEXT NOT NULL CHECK (factor_kind = 'totp'),
  label TEXT NOT NULL,
  secret_ciphertext TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  verified_at TIMESTAMPTZ,
  last_used_step BIGINT NOT NULL DEFAULT -1
);

CREATE INDEX IF NOT EXISTS planb_admin_mfa_factors_admin
  ON planb_admin_mfa_factors(admin_id);

CREATE TABLE IF NOT EXISTS planb_admin_recovery_codes (
  recovery_code_id UUID PRIMARY KEY,
  admin_id UUID NOT NULL REFERENCES planb_admin_accounts(admin_id) ON DELETE RESTRICT,
  code_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  used_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS planb_admin_sessions (
  session_id UUID PRIMARY KEY,
  admin_id UUID NOT NULL REFERENCES planb_admin_accounts(admin_id) ON DELETE RESTRICT,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  mfa_verified_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS planb_admin_sessions_admin_expiry
  ON planb_admin_sessions(admin_id, expires_at DESC);

CREATE TABLE IF NOT EXISTS planb_admin_audit_events (
  event_id UUID PRIMARY KEY,
  actor_admin_id UUID REFERENCES planb_admin_accounts(admin_id) ON DELETE RESTRICT,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS planb_admin_audit_events_created
  ON planb_admin_audit_events(created_at DESC);

CREATE TABLE IF NOT EXISTS planb_admin_auth_meta (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  owner_admin_id UUID REFERENCES planb_admin_accounts(admin_id) ON DELETE RESTRICT,
  prize_pool JSONB NOT NULL DEFAULT '{"mode":"manual","walletAddress":"","snapshots":[]}'::jsonb,
  revision BIGINT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Keep a compact state envelope to support an atomic, lossless transition from
-- the current JSON model. Application cutover is a separate, explicit step.
CREATE TABLE IF NOT EXISTS planb_admin_auth_state (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  state JSONB NOT NULL,
  source_sha256 TEXT,
  revision BIGINT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMIT;
