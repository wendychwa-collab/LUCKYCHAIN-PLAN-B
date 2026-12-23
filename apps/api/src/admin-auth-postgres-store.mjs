import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";

const DEFAULT_STATE = {
  admins: [], sessions: [], factors: [], recoveryCodes: [], audit: [],
  ownerAdminId: null,
  prizePool: { mode: "manual", walletAddress: "", snapshots: [] }
};

function normalizeState(parsed) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Legacy admin auth state must be a JSON object");
  }
  for (const key of ["admins", "sessions", "factors", "recoveryCodes", "audit"]) {
    if (!Array.isArray(parsed[key] ?? [])) throw new Error("Legacy admin auth state has invalid " + key);
  }
  const state = {
    ...DEFAULT_STATE, ...parsed,
    admins: parsed.admins ?? [], sessions: parsed.sessions ?? [],
    factors: parsed.factors ?? [], recoveryCodes: parsed.recoveryCodes ?? [],
    audit: parsed.audit ?? [],
    prizePool: {
      mode: parsed.prizePool?.mode === "wallet" ? "wallet" : "manual",
      walletAddress: typeof parsed.prizePool?.walletAddress === "string" ? parsed.prizePool.walletAddress : "",
      snapshots: Array.isArray(parsed.prizePool?.snapshots) ? parsed.prizePool.snapshots : []
    }
  };
  if (state.ownerAdminId && !state.admins.some(a => a.id === state.ownerAdminId && a.active)) {
    throw new Error("Legacy Owner reference does not identify an active administrator");
  }
  return state;
}

function iso(value) {
  const date = value == null ? new Date() : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error("Invalid administrator timestamp");
  return date.toISOString();
}

export function createAdminAuthPostgresStore({ databaseUrl = process.env.DATABASE_URL } = {}) {
  if (!databaseUrl) throw new Error("DATABASE_URL is required for PostgreSQL administrator persistence");
  const pool = new Pool({
    connectionString: databaseUrl, max: 3, connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 10000, keepAlive: true,
    ssl: process.env.PLANB_PG_SSL === "disable" ? false : { rejectUnauthorized: true },
    application_name: "planb-admin-auth"
  });

  async function loadState() {
    const result = await pool.query(
      "SELECT state FROM planb_admin_auth_state WHERE singleton = TRUE"
    );
    if (!result.rowCount) {
      throw new Error("PostgreSQL administrator state is missing; refusing to create an empty Owner or replace existing identities");
    }
    return normalizeState(result.rows[0].state);
  }

  async function writeNormalized(client, state) {
    await client.query("UPDATE planb_admin_auth_meta SET owner_admin_id = NULL WHERE singleton = TRUE");
    for (const table of [
      "planb_admin_audit_events", "planb_admin_sessions",
      "planb_admin_recovery_codes", "planb_admin_mfa_factors",
      "planb_admin_roles", "planb_admin_accounts"
    ]) await client.query("DELETE FROM " + table);

    for (const admin of state.admins) {
      await client.query(
        `INSERT INTO planb_admin_accounts(admin_id,username,display_name,password_hash,active,must_change_password,created_at,updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,now())`,
        [admin.id, admin.username, admin.display_name || admin.username, admin.password_hash,
          admin.active !== false, Boolean(admin.must_change_password), iso(admin.created_at)]
      );
      for (const role of [...new Set(admin.roles || [])]) {
        await client.query("INSERT INTO planb_admin_roles(admin_id,role) VALUES ($1,$2)", [admin.id, role]);
      }
    }
    for (const factor of state.factors) {
      await client.query(
        `INSERT INTO planb_admin_mfa_factors(factor_id,admin_id,factor_kind,label,secret_ciphertext,created_at,verified_at,last_used_step)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [factor.id, factor.adminId, factor.kind || "totp", factor.label || "管理員驗證器",
          factor.secretCiphertext, iso(factor.createdAt), factor.verifiedAt ? iso(factor.verifiedAt) : null,
          Number.isInteger(factor.lastUsedStep) ? factor.lastUsedStep : -1]
      );
    }
    for (const code of state.recoveryCodes) {
      await client.query(
        "INSERT INTO planb_admin_recovery_codes(recovery_code_id,admin_id,code_hash,created_at,used_at) VALUES ($1,$2,$3,$4,$5)",
        [code.id, code.adminId, code.codeHash, iso(code.createdAt), code.usedAt ? iso(code.usedAt) : null]
      );
    }
    for (const session of state.sessions) {
      await client.query(
        "INSERT INTO planb_admin_sessions(session_id,admin_id,token_hash,created_at,expires_at,mfa_verified_at) VALUES ($1,$2,$3,$4,$5,$6)",
        [session.id, session.adminId, session.tokenHash, iso(session.createdAt), iso(session.expiresAt),
          session.mfaVerifiedAt ? iso(session.mfaVerifiedAt) : null]
      );
    }
    for (const event of state.audit) {
      const actorId = state.admins.some(a => a.id === event.actorId) ? event.actorId : null;
      await client.query(
        "INSERT INTO planb_admin_audit_events(event_id,actor_admin_id,actor_name,action,detail,created_at) VALUES ($1,$2,$3,$4,$5::jsonb,$6)",
        [event.id, actorId, event.actor || "system", event.action || "unknown",
          JSON.stringify(event.detail || {}), iso(event.at)]
      );
    }
    await client.query(
      `INSERT INTO planb_admin_auth_meta(singleton,owner_admin_id,prize_pool,revision,updated_at)
       VALUES (TRUE,$1,$2::jsonb,1,now())
       ON CONFLICT (singleton) DO UPDATE SET owner_admin_id=EXCLUDED.owner_admin_id,
       prize_pool=EXCLUDED.prize_pool, revision=planb_admin_auth_meta.revision+1, updated_at=now()`,
      [state.ownerAdminId, JSON.stringify(state.prizePool)]
    );
  }

  async function saveState(state) {
    const normalized = normalizeState(state);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext('planb-admin-auth-state'))");
      const existing = await client.query("SELECT revision FROM planb_admin_auth_state WHERE singleton=TRUE FOR UPDATE");
      if (!existing.rowCount) {
        throw new Error("PostgreSQL administrator state has not been imported; refusing first-write initialization");
      }
      await client.query(
        "UPDATE planb_admin_auth_state SET state=$1::jsonb,revision=revision+1,updated_at=now() WHERE singleton=TRUE",
        [JSON.stringify(normalized)]
      );
      await writeNormalized(client, normalized);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { client.release(); }
  }

  async function importLegacyJson(path) {
    const raw = await readFile(path, "utf8");
    const state = normalizeState(JSON.parse(raw));
    if (!state.ownerAdminId || !state.admins.some(a => a.id === state.ownerAdminId && a.active)) {
      throw new Error("Legacy import requires the existing active Owner; empty or ownerless JSON cannot initialize PostgreSQL authentication");
    }
    const sourceSha256 = createHash("sha256").update(raw).digest("hex");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext('planb-admin-auth-state'))");
      const existing = await client.query("SELECT source_sha256 FROM planb_admin_auth_state WHERE singleton=TRUE FOR UPDATE");
      if (existing.rowCount) {
        if (existing.rows[0].source_sha256 === sourceSha256) {
          await client.query("ROLLBACK");
          return { imported: false, alreadyImported: true, sourceSha256 };
        }
        throw new Error("Administrator state already exists in PostgreSQL; refusing overwrite");
      }
      await client.query(
        "INSERT INTO planb_admin_auth_state(singleton,state,source_sha256,revision) VALUES(TRUE,$1::jsonb,$2,1)",
        [JSON.stringify(state), sourceSha256]
      );
      await writeNormalized(client, state);
      await client.query("COMMIT");
      return { imported: true, sourceSha256, admins: state.admins.length,
        sessions: state.sessions.length, factors: state.factors.length,
        recoveryCodes: state.recoveryCodes.length, auditEvents: state.audit.length };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { client.release(); }
  }

  return {
    pool, loadState, saveState, importLegacyJson,
    close: () => pool.end()
  };
}
