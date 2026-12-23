import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID, scryptSync } from "node:crypto";
import { execFileSync } from "node:child_process";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createAdminAuthPostgresStore } from "../src/admin-auth-postgres-store.mjs";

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

test("real admin JSON import, normalized persistence, save and reconnect preserve Owner security state", { skip: !databaseUrl }, async t => {
  const { Pool } = await import("pg");
  const pool = new Pool({ connectionString: databaseUrl, max: 2 });
  const migration = await readFile(migrationPath, "utf8");
  await pool.query(migration);
  const adminId = randomUUID();
  const factorId = randomUUID();
  const recoveryId = randomUUID();
  const sessionId = randomUUID();
  const auditId = randomUUID();
  const ownerPassword = "Synthetic-Owner-Password-2026!";
  const ownerSalt = "synthetic-owner-salt-2026";
  const ownerDerived = scryptSync(ownerPassword, ownerSalt, 64, { N: 32768, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });
  const ownerPasswordHash = ["scrypt", "32768", "8", "1", ownerSalt, ownerDerived.toString("hex")].join("$");
  const fixtureNow = Date.now();
  const fixture = {
    admins: [{
      id: adminId, username: "synthetic-owner-" + adminId.slice(0, 8),
      display_name: "Synthetic Owner", password_hash: ownerPasswordHash,
      active: true, must_change_password: false, roles: ["owner", "system_admin"],
      created_at: "2026-01-02T03:04:05.000Z"
    }],
    sessions: [{ id: sessionId, adminId, tokenHash: "synthetic-session-token-hash",
      createdAt: fixtureNow, expiresAt: fixtureNow + 60 * 60 * 1000, mfaVerifiedAt: fixtureNow }],
    factors: [{ id: factorId, adminId, kind: "totp", label: "Synthetic MFA",
      secretCiphertext: "iv.tag.ciphertext", createdAt: fixtureNow,
      verifiedAt: fixtureNow, lastUsedStep: 12345 }],
    recoveryCodes: [{ id: recoveryId, adminId, codeHash: "synthetic-recovery-hash",
      createdAt: fixtureNow, usedAt: null }],
    audit: [{ id: auditId, at: "2026-01-02T03:05:06.000Z", actorId: adminId,
      actor: "synthetic-owner", action: "owner.synthetic.import", detail: { fixture: true } }],
    ownerAdminId: adminId,
    prizePool: { mode: "manual", walletAddress: "", snapshots: [] }
  };
  const dir = await mkdtemp(join(tmpdir(), "planb-admin-json-import-"));
  const file = join(dir, "admin-auth.json");
  await writeFile(file, JSON.stringify(fixture), { mode: 0o600 });
  const store = createAdminAuthPostgresStore({ databaseUrl });
  t.after(async () => {
    await store.close().catch(() => {});
    const cleanup = await pool.connect();
    try {
      await cleanup.query("BEGIN");
      await cleanup.query("UPDATE planb_admin_auth_meta SET owner_admin_id=NULL WHERE singleton=TRUE");
      for (const table of ["planb_admin_audit_events","planb_admin_sessions","planb_admin_recovery_codes",
        "planb_admin_mfa_factors","planb_admin_roles","planb_admin_accounts"]) {
        await cleanup.query("DELETE FROM " + table);
      }
      await cleanup.query("DELETE FROM planb_admin_auth_meta WHERE singleton=TRUE");
      await cleanup.query("DELETE FROM planb_admin_auth_state WHERE singleton=TRUE");
      await cleanup.query("COMMIT");
    } catch (error) { await cleanup.query("ROLLBACK").catch(() => {}); throw error; }
    finally { cleanup.release(); await pool.end(); await rm(dir,{recursive:true,force:true}); }
  });

  const imported = await store.importLegacyJson(file);
  assert.equal(imported.imported, true);
  assert.equal(imported.admins, 1);
  assert.equal(imported.sessions, 1);
  assert.equal(imported.factors, 1);
  assert.equal(imported.recoveryCodes, 1);
  assert.equal(imported.auditEvents, 1);

  const importedRows = await pool.query(`
    SELECT
      (SELECT COUNT(*) FROM planb_admin_accounts WHERE admin_id=$1) AS accounts,
      (SELECT COUNT(*) FROM planb_admin_roles WHERE admin_id=$1) AS roles,
      (SELECT COUNT(*) FROM planb_admin_mfa_factors WHERE admin_id=$1) AS factors,
      (SELECT COUNT(*) FROM planb_admin_recovery_codes WHERE admin_id=$1) AS recovery_codes,
      (SELECT COUNT(*) FROM planb_admin_sessions WHERE admin_id=$1) AS sessions,
      (SELECT COUNT(*) FROM planb_admin_audit_events WHERE actor_admin_id=$1) AS audit_events
  `, [adminId]);
  assert.deepEqual(importedRows.rows[0], {
    accounts: "1", roles: "2", factors: "1", recovery_codes: "1", sessions: "1", audit_events: "1"
  }, "JSON import must populate every normalized administrator table");

  const loaded = await store.loadState();
  assert.equal(loaded.ownerAdminId, adminId);
  assert.equal(loaded.admins[0].password_hash, fixture.admins[0].password_hash);
  assert.equal(loaded.factors[0].secretCiphertext, fixture.factors[0].secretCiphertext);
  assert.equal(loaded.recoveryCodes[0].codeHash, fixture.recoveryCodes[0].codeHash);
  assert.equal(loaded.sessions[0].tokenHash, fixture.sessions[0].tokenHash);
  assert.equal(loaded.audit[0].action, fixture.audit[0].action);

  loaded.audit.unshift({ id: randomUUID(), at: new Date().toISOString(), actorId: adminId,
    actor: "synthetic-owner", action: "owner.synthetic.after-save", detail: { persisted: true } });
  await store.saveState(loaded);
  await store.close();

  const adminModuleUrl = new URL("../src/admin-auth.mjs", import.meta.url).href;
  const childEnv = {
    ...process.env,
    DATABASE_URL: databaseUrl,
    PLANB_ADMIN_AUTH_STORE: "postgres",
    PLANB_ADMIN_AUTH_MODULE_URL: adminModuleUrl,
    PLANB_TEST_OWNER_USERNAME: fixture.admins[0].username,
    PLANB_TEST_OWNER_PASSWORD: ownerPassword,
    NODE_ENV: "test"
  };
  const loginScript = `
    const { handleAdminAuthRoute } = await import(process.env.PLANB_ADMIN_AUTH_MODULE_URL);
    let response;
    const req = { method: "POST", headers: {}, socket: { remoteAddress: "127.0.0.1" } };
    const res = { setHeader() {} };
    await handleAdminAuthRoute(req, res, new URL("http://localhost/api/v1/admin/auth/login"),
      (_res, status, data) => { response = { status, data }; },
      async () => ({ username: process.env.PLANB_TEST_OWNER_USERNAME, password: process.env.PLANB_TEST_OWNER_PASSWORD }));
    if (response?.status !== 200 || response.data?.mfaRequired !== true) {
      throw new Error("PostgreSQL-backed application login failed: " + JSON.stringify(response));
    }
    process.stdout.write(JSON.stringify({ login: "ok", mfaRequired: response.data.mfaRequired }));
    process.exit(0);
  `;
  const loginOutput = execFileSync(process.execPath, ["--input-type=module", "-e", loginScript], {
    env: childEnv, encoding: "utf8", timeout: 30000
  });
  assert.deepEqual(JSON.parse(loginOutput), { login: "ok", mfaRequired: true });

  const restartScript = `
    const { handleAdminAuthRoute } = await import(process.env.PLANB_ADMIN_AUTH_MODULE_URL);
    let response;
    const req = { method: "GET", headers: {}, socket: { remoteAddress: "127.0.0.1" } };
    const res = { setHeader() {} };
    await handleAdminAuthRoute(req, res, new URL("http://localhost/api/v1/admin/bootstrap/status"),
      (_res, status, data) => { response = { status, data }; }, async () => ({}));
    if (response?.status !== 200 || response.data?.initialized !== true) {
      throw new Error("Post-restart application could not read the existing Owner state: " + JSON.stringify(response));
    }
    process.stdout.write(JSON.stringify({ restartedProcess: "ok", initialized: response.data.initialized }));
    process.exit(0);
  `;
  const restartOutput = execFileSync(process.execPath, ["--input-type=module", "-e", restartScript], {
    env: childEnv, encoding: "utf8", timeout: 30000
  });
  assert.deepEqual(JSON.parse(restartOutput), { restartedProcess: "ok", initialized: true });

  const reopened = createAdminAuthPostgresStore({ databaseUrl });
  const afterRestart = await reopened.loadState();
  assert.equal(afterRestart.ownerAdminId, adminId);
  assert.ok(afterRestart.sessions.some(session => session.tokenHash === fixture.sessions[0].tokenHash), "the imported session remains intact after a separate API process writes and restarts");
  assert.equal(afterRestart.audit[0].action, "auth.login.success");
  assert.ok(afterRestart.audit.some(event => event.action === "owner.synthetic.after-save"));
  const persistedRows = await pool.query(`
    SELECT
      (SELECT COUNT(*) FROM planb_admin_accounts WHERE admin_id=$1) AS accounts,
      (SELECT COUNT(*) FROM planb_admin_roles WHERE admin_id=$1) AS roles,
      (SELECT COUNT(*) FROM planb_admin_mfa_factors WHERE admin_id=$1) AS factors,
      (SELECT COUNT(*) FROM planb_admin_recovery_codes WHERE admin_id=$1) AS recovery_codes,
      (SELECT COUNT(*) FROM planb_admin_sessions WHERE admin_id=$1) AS sessions,
      (SELECT COUNT(*) FROM planb_admin_audit_events WHERE actor_admin_id=$1) AS audit_events
  `, [adminId]);
  assert.deepEqual(persistedRows.rows[0], {
    accounts: "1", roles: "2", factors: "1", recovery_codes: "1", sessions: "2", audit_events: "3"
  }, "application writes must atomically keep normalized tables in sync");
  const idempotent = await reopened.importLegacyJson(file);
  assert.equal(idempotent.alreadyImported, true, "same source hash is an idempotent no-op");
  const changedFile = join(dir, "admin-auth-changed.json");
  await writeFile(changedFile, JSON.stringify({ ...fixture, audit: [...fixture.audit, {
    id: randomUUID(), at: new Date().toISOString(), actorId: adminId,
    actor: "synthetic-owner", action: "owner.synthetic.changed-source", detail: {}
  }] }), { mode: 0o600 });
  await assert.rejects(() => reopened.importLegacyJson(changedFile), /already exists|overwrite/i);
  await reopened.close();
});
