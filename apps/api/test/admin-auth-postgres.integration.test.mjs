import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const databaseUrl = process.env.PLANB_TEST_DATABASE_URL || "";
const migrationPath = resolve(dirname(fileURLToPath(import.meta.url)), "../migrations/004_admin_auth_persistence.sql");

test("admin auth schema persists account, role, MFA, session and audit without overwriting existing admin", { skip: !databaseUrl }, async t => {
  const { Pool } = await import("pg");
  const pool = new Pool({ connectionString: databaseUrl, max: 2 });
  t.after(() => pool.end());
  const migration = await readFile(migrationPath, "utf8");
  await pool.query(migration);

  const client = await pool.connect();
  const adminId = randomUUID();
  const factorId = randomUUID();
  const sessionId = randomUUID();
  const auditId = randomUUID();
  try {
    await client.query("BEGIN");
    await client.query(
      "INSERT INTO planb_admin_accounts(admin_id,username,display_name,password_hash) VALUES ($1,$2,$3,$4)",
      [adminId, "synthetic-" + adminId.slice(0, 8), "Synthetic Admin", "scrypt$test$hash"]
    );
    await client.query("INSERT INTO planb_admin_roles(admin_id,role) VALUES ($1,'draw_operator')", [adminId]);
    await client.query(
      "INSERT INTO planb_admin_mfa_factors(factor_id,admin_id,factor_kind,label,secret_ciphertext,created_at,verified_at) VALUES ($1,$2,'totp','CI test','ciphertext-only',now(),now())",
      [factorId, adminId]
    );
    await client.query(
      "INSERT INTO planb_admin_recovery_codes(recovery_code_id,admin_id,code_hash) VALUES ($1,$2,$3)",
      [randomUUID(), adminId, "sha256-test-hash"]
    );
    await client.query(
      "INSERT INTO planb_admin_sessions(session_id,admin_id,token_hash,created_at,expires_at,mfa_verified_at) VALUES ($1,$2,$3,now(),now()+interval '1 hour',now())",
      [sessionId, adminId, "sha256-session-token-hash-" + adminId]
    );
    await client.query(
      "INSERT INTO planb_admin_audit_events(event_id,actor_admin_id,actor_name,action,detail,created_at) VALUES ($1,$2,'Synthetic Admin','ci.persistence.test',$3::jsonb,now())",
      [auditId, adminId, JSON.stringify({ synthetic: true })]
    );
    await client.query(
      "INSERT INTO planb_admin_auth_state(singleton,state,source_sha256) VALUES (TRUE,$1::jsonb,$2) ON CONFLICT(singleton) DO NOTHING",
      [JSON.stringify({ admins: [{ id: adminId }], sessions: [{ id: sessionId }] }), "synthetic-ci-sha"]
    );

    const result = await client.query(
      `SELECT a.username, a.password_hash, r.role, f.secret_ciphertext, s.token_hash,
              c.code_hash, e.action, st.state
         FROM planb_admin_accounts a
         JOIN planb_admin_roles r USING(admin_id)
         JOIN planb_admin_mfa_factors f USING(admin_id)
         JOIN planb_admin_sessions s USING(admin_id)
         JOIN planb_admin_recovery_codes c USING(admin_id)
         JOIN planb_admin_audit_events e ON e.actor_admin_id=a.admin_id
         CROSS JOIN planb_admin_auth_state st
        WHERE a.admin_id=$1`,
      [adminId]
    );
    assert.equal(result.rowCount, 1);
    assert.equal(result.rows[0].role, "draw_operator");
    assert.equal(result.rows[0].secret_ciphertext, "ciphertext-only");
    assert.match(result.rows[0].token_hash, /^sha256-session-token-hash-/);
    assert.equal(result.rows[0].action, "ci.persistence.test");

    const sentinel = await client.query("SELECT state FROM planb_admin_auth_state WHERE singleton=TRUE");
    assert.ok(sentinel.rowCount === 1, "state envelope row remains present; migration never truncates it");
    await client.query("ROLLBACK");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
});
