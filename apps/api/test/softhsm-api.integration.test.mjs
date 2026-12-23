import test from "node:test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

test("API hands an OWNER-signed encrypted draw to its managed SoftHSM Worker", { skip: process.env.RUN_SOFTHSM_INTEGRATION !== "1" || !process.env.PLANB_TEST_DATABASE_URL }, async () => {
  const apiDir = fileURLToPath(new URL("..", import.meta.url));
  const repoRoot = resolve(apiDir, "../..");
  const workerDir = join(repoRoot, "apps/crypto-worker");
  const testClockPath = join(workerDir, "test", "test-clock.mjs");
  const root = await mkdtemp(join(tmpdir(), "planb-api-softhsm-"));
  const tokenDir = join(root, "tokens");
  const confDir = join(root, "softhsm");
  const keysDir = join(root, "keys");
  const queueDir = join(root, "queue");
  const releasedDir = join(root, "released");
  const dataFile = join(root, "plan-b.json");
  const adminAuthFile = join(root, "admin-auth.json");
  const viewWallet = "0x0000000000000000000000000000000000000001";
  const ownerSessionToken = "synthetic-owner-view-session-token";
  const ownerId = randomUUID();
  const databaseUrl = process.env.PLANB_TEST_DATABASE_URL;
  const schemaName = "planb_draw_views_" + randomUUID().replaceAll("-", "");
  let rootPool;
  let scopedDatabaseUrl;
  const port = 43200 + (process.pid % 1000);
  const base = `http://127.0.0.1:${port}`;
  let api;
  let apiOutput = "";

  await Promise.all([mkdir(tokenDir), mkdir(confDir), mkdir(keysDir), mkdir(queueDir), mkdir(releasedDir)]);
  const env = {
    ...process.env,
    SOFTHSM_PIN: "12345678",
    SOFTHSM_SO_PIN: "87654321",
    TOKEN_DIR: tokenDir,
    KEYS_DIR: keysDir,
    CONF_DIR: confDir,
    SOFTHSM2_CONF: join(confDir, "softhsm2.conf"),
    PKCS11_MODULE: process.env.PKCS11_MODULE || "/usr/lib/softhsm/libsofthsm2.so",
    PKCS11_TOKEN_LABEL: "planb-api-test",
    PKCS11_KEY_LABEL: "planb-draw-decrypt",
    PKCS11_KEY_ID: "01",
    QUEUE_DIR: queueDir,
    RELEASED_DIR: releasedDir,
    PLANB_ADMIN_TOKEN: "planb-test-owner-token-0123456789-abcd",
    PLANB_PG_SSL: "disable",
    PLANB_REQUIRE_POSTGRES: "true",
    PLANB_ADMIN_AUTH_STORE: "postgres",
    PLANB_ADMIN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64url")
  };

  const run = (command, args, options = {}) => {
    const result = spawnSync(command, args, { cwd: workerDir, env, encoding: "utf8", ...options });
    if (result.status !== 0) throw new Error((result.stderr || result.stdout || "Command failed") + " (" + command + ")");
    return result.stdout;
  };

  try {
    const { Pool } = await import("pg");
    rootPool = new Pool({ connectionString: databaseUrl, ssl: false, max: 2 });
    await rootPool.query('CREATE SCHEMA "' + schemaName + '"');
    const scopedUrl = new URL(databaseUrl);
    scopedUrl.searchParams.set("options", "-c search_path=" + schemaName + ",public");
    scopedDatabaseUrl = scopedUrl.toString();

    const initialState = {
      settings: { brandName: "PLAN B QA", pgpPublicKey: "", drawTime: "21:00", timezone: "Asia/Shanghai" },
      draws: [], payments: [], tickets: [], settlements: []
    };
    await writeFile(dataFile, JSON.stringify(initialState), { mode: 0o600 });
    const initialStore = await createPostgresStore({
      databaseUrl: scopedDatabaseUrl, legacyStatePath: dataFile,
      defaultState: initialState
    });
    await initialStore.close();

    const ticketCreatedAt = new Date().toISOString();
    const ownerAuthState = {
      admins: [{
        id: ownerId, username: "synthetic-owner-view", display_name: "Synthetic QA Owner",
        password_hash: "scrypt$synthetic-not-a-login-credential", active: true,
        must_change_password: false, roles: ["owner", "system_admin"], created_at: ticketCreatedAt
      }],
      sessions: [{
        id: randomUUID(), adminId: ownerId,
        tokenHash: createHash("sha256").update(ownerSessionToken).digest("hex"),
        createdAt: Date.now(), expiresAt: Date.now() + 60 * 60 * 1000, mfaVerifiedAt: Date.now()
      }],
      factors: [], recoveryCodes: [], audit: [], ownerAdminId: ownerId,
      prizePool: { mode: "manual", walletAddress: "", snapshots: [] }
    };
    await writeFile(adminAuthFile, JSON.stringify(ownerAuthState), { mode: 0o600 });
    const adminStore = createAdminAuthPostgresStore({ databaseUrl: scopedDatabaseUrl });
    const importedOwner = await adminStore.importLegacyJson(adminAuthFile);
    assert.equal(importedOwner.imported, true);
    await adminStore.close();

    run("bash", ["scripts/provision-softhsm.sh"]);
    run(process.execPath, ["scripts/generate-test-owner.mjs", keysDir]);
    const drawPath = join(root, "draw.json");
    const manifestPath = join(queueDir, "20261229.json");
    await writeFile(drawPath, JSON.stringify({ round: "20261229", mainNumbers: [3, 8, 16, 22, 31, 45], specialNumber: 19 }));
    // The signed timestamp remains exactly 21:00 Asia/Taipei. Accelerate only
    // the test child processes via NODE_OPTIONS; production time checks stay intact.
    const nextTaipeiDay = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const releaseDate = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit"
    }).format(nextTaipeiDay);
    const releaseAtDate = new Date(releaseDate + "T21:00:00+08:00");
    assert.ok(releaseAtDate.getTime() > Date.now(), "test release must be in the future");
    const releaseAt = releaseAtDate.toISOString();
    const acceleratedEnv = {
      ...env,
      NODE_OPTIONS: "--import=" + testClockPath,
      PLANB_TEST_CLOCK_BASE_MS: String(releaseAtDate.getTime() - 3500)
    };
    run(process.execPath, ["--import", join(workerDir, "test", "test-clock-now-only.mjs"), "scripts/prepare-draw.mjs", drawPath, join(keysDir, "draw-encryption-public.pem"), join(keysDir, "test-owner-private.asc"), releaseAt, manifestPath], {
      env: { ...acceleratedEnv, OWNER_TEST: "1", PLANB_TEST_CLOCK_BASE_MS: String(releaseAtDate.getTime() - 3500) }
    });
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    await rm(manifestPath);

    const fingerprint = (await readFile(join(keysDir, "test-owner-public-fingerprint.txt"), "utf8")).trim();
    const ticketCreatedAt = new Date().toISOString();
    await writeFile(dataFile, JSON.stringify({
      settings: { brandName: "PLAN B QA", pgpPublicKey: "", drawTime: "21:00", timezone: "Asia/Shanghai" },
      draws: [], payments: [],
      tickets: [{
        ticketId: "SYNTH-VIEW-ACCEPTANCE-001", round: "20261229",
        mainNumbers: [3, 8, 16, 22, 31, 45], specialNumber: 19,
        payment: {
          wallet: viewWallet, txHash: "0xsynthetic-view-acceptance",
          amountWei: "1000000000000000", currency: "tBNB", chainId: 97,
          verifiedAt: ticketCreatedAt
        },
        oddsSnapshot: { first: "10", second: "5" },
        prizeRuleVersion: 1, rulesVersion: "planb-draw-rules-v1",
        createdAt: ticketCreatedAt, status: "testnet-paid"
      }],
      settlements: []
    }), { mode: 0o600 });
    const ownerAuthState = {
      admins: [{
        id: ownerId, username: "synthetic-owner-view", display_name: "Synthetic QA Owner",
        password_hash: "scrypt$synthetic-not-a-login-credential", active: true,
        must_change_password: false, roles: ["owner", "system_admin"], created_at: ticketCreatedAt
      }],
      sessions: [{
        id: "00000000-0000-4000-8000-000000000098", adminId: ownerId,
        tokenHash: createHash("sha256").update(ownerSessionToken).digest("hex"),
        createdAt: Date.now(), expiresAt: Date.now() + 60 * 60 * 1000, mfaVerifiedAt: Date.now()
      }],
      factors: [], recoveryCodes: [], audit: [], ownerAdminId: ownerId,
      prizePool: { mode: "manual", walletAddress: "", snapshots: [] }
    };
    await writeFile(adminAuthFile, JSON.stringify(ownerAuthState), { mode: 0o600 });
    api = spawn(process.execPath, ["src/server.mjs"], {
      cwd: apiDir,
      env: {
        ...env,
        DATABASE_URL: scopedDatabaseUrl,
        PORT: String(port),
        PLANB_DATA_FILE: dataFile,
        PLANB_ADMIN_AUTH_STORE: "postgres",
        PLANB_REQUIRE_POSTGRES: "true",
        PLANB_TEST_CLOCK_BASE_MS: String(releaseAtDate.getTime() - 15000),
        OWNER_PUBLIC_KEY_FILE: join(keysDir, "test-owner-public.asc"),
        OWNER_PUBLIC_KEY_FINGERPRINT: fingerprint,
        DRAW_ENCRYPTION_PUBLIC_KEY_FILE: join(keysDir, "draw-encryption-public.pem"),
        START_CRYPTO_WORKER: "true",
        NODE_OPTIONS: "--import=" + testClockPath,
        PLANB_TEST_CLOCK_BASE_MS: String(releaseAtDate.getTime() - 15000)
      },
      stdio: ["ignore", "pipe", "pipe"]
    });
    api.stdout.on("data", (chunk) => { apiOutput += chunk.toString(); });
    api.stderr.on("data", (chunk) => { apiOutput += chunk.toString(); });

    let health = null;
    for (let i = 0; i < 80; i++) {
      try {
        const response = await fetch(base + "/health");
        if (response.ok) { health = await response.json(); break; }
      } catch {}
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 150));
    }
    assert.ok(health, "API did not start. Diagnostics: " + apiOutput);

    for (let i = 0; i < 40 && health.cryptoWorker !== "running"; i++) {
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 100));
      const response = await fetch(base + "/health");
      health = await response.json();
    }
    assert.equal(health.cryptoWorker, "running", "Managed Worker did not reach running state. Health: " + JSON.stringify(health) + ". Diagnostics: " + apiOutput);

    const submit = await fetch(base + "/api/draws", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer planb-test-owner-token-0123456789-abcd" },
      body: JSON.stringify({ manifest })
    });
    assert.equal(submit.status, 201, "API rejected signed manifest: " + await submit.text() + ". Diagnostics: " + apiOutput);

    // Insert a synthetic paid ticket after the scheduled round exists in
    // PostgreSQL, so its round foreign key and later reconciliation are real.
    const appStore = await createPostgresStore({
      databaseUrl: scopedDatabaseUrl,
      defaultState: {
        settings: { brandName: "PLAN B QA", pgpPublicKey: "", drawTime: "21:00", timezone: "Asia/Shanghai" },
        draws: [], payments: [], tickets: [], settlements: []
      }
    });
    try {
      await appStore.withAdvisoryLock(async () => {
        const state = await appStore.loadState();
        state.tickets.push({
          ticketId: "SYNTH-VIEW-ACCEPTANCE-001", round: "20261229",
          mainNumbers: [3, 8, 16, 22, 31, 45], specialNumber: 19,
          payment: {
            wallet: viewWallet, txHash: "0xsynthetic-view-acceptance",
            amountWei: "1000000000000000", currency: "tBNB", chainId: 97,
            verifiedAt: new Date().toISOString()
          },
          oddsSnapshot: { firstPrizeMultiplier: "10", secondPrizeMultiplier: "5" },
          rulesVersion: "planb-draw-rules-v1", createdAt: new Date().toISOString(),
          status: "testnet-paid"
        });
        await appStore.saveState(state);
      });
    } finally { await appStore.close(); }

    let completed = null;
    for (let i = 0; i < 100; i++) {
      const response = await fetch(base + "/api/draws");
      const draws = await response.json();
      if (draws[0]?.status === "completed") { completed = draws[0]; break; }
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 250));
    }
    assert.ok(completed, "API did not observe a verified Worker release. Diagnostics: " + apiOutput);
    assert.deepEqual(completed.mainNumbers, [3, 8, 16, 22, 31, 45]);
    assert.equal(completed.specialNumber, 19);

    const confirm = await fetch(base + "/api/draws/20261229/complete", { method: "POST", headers: { authorization: "Bearer planb-test-owner-token-0123456789-abcd" } });
    assert.equal(confirm.status, 200);
    assert.equal((await confirm.json()).status, "completed");

    // Acceptance gate: homepage, public archive, customer history and OWNER
    // must all resolve the same immutable release version and number set.
    const homepageResponse = await fetch(base + "/api/draws/next");
    assert.equal(homepageResponse.status, 200);
    const homepageDraw = await homepageResponse.json();
    assert.equal(homepageDraw.round, "20261229");
    assert.equal(homepageDraw.releaseVersion, 1);
    assert.deepEqual(homepageDraw.mainNumbers, [3, 8, 16, 22, 31, 45]);
    assert.equal(homepageDraw.specialNumber, 19);

    const archiveResponse = await fetch(base + "/api/draws");
    assert.equal(archiveResponse.status, 200);
    const archiveDraw = (await archiveResponse.json()).find(item => item.round === "20261229");
    assert.equal(archiveDraw.releaseVersion, homepageDraw.releaseVersion);
    assert.deepEqual(archiveDraw.mainNumbers, homepageDraw.mainNumbers);
    assert.equal(archiveDraw.specialNumber, homepageDraw.specialNumber);

    const customerResponse = await fetch(base + "/api/v1/testnet/wallet/summary?wallet=" + viewWallet);
    assert.equal(customerResponse.status, 200);
    const customerSummary = await customerResponse.json();
    const customerPurchase = customerSummary.purchases.find(item => item.ticketId === "SYNTH-VIEW-ACCEPTANCE-001");
    assert.ok(customerPurchase?.settlement, "customer ticket must be reconciled against the official draw");
    assert.equal(customerPurchase.settlement.drawVersion, homepageDraw.releaseVersion);
    assert.equal(customerPurchase.settlement.prizeLevel, "FIRST");

    const ownerResponse = await fetch(base + "/api/v1/admin/draws", {
      headers: { cookie: "__Host-planb_admin_session=" + encodeURIComponent(ownerSessionToken) }
    });
    assert.equal(ownerResponse.status, 200, "OWNER view must accept the synthetic QA Owner session");
    const ownerDraw = (await ownerResponse.json()).draws.find(item => item.round === "20261229");
    assert.equal(ownerDraw.releaseVersion, homepageDraw.releaseVersion);
    assert.deepEqual(ownerDraw.mainNumbers, homepageDraw.mainNumbers);
    assert.equal(ownerDraw.specialNumber, homepageDraw.specialNumber);

    const releasedPath = join(releasedDir, "20261229.json");
    const releasedRecord = JSON.parse(await readFile(releasedPath, "utf8"));
    const originalScheduledAt = releasedRecord.scheduledAt;
    releasedRecord.scheduledAt = new Date(Date.now() + 60_000).toISOString();
    await writeFile(releasedPath, JSON.stringify(releasedRecord, null, 2));
    const tamperedRead = await fetch(base + "/api/draws");
    assert.equal(tamperedRead.status, 200, "PostgreSQL mode must read the immutable database release record, not a mutable local file");
    const tamperedDraw = (await tamperedRead.json()).find(item => item.round === "20261229");
    assert.deepEqual(tamperedDraw.mainNumbers, [3, 8, 16, 22, 31, 45]);

    releasedRecord.scheduledAt = originalScheduledAt;
    await writeFile(releasedPath, JSON.stringify(releasedRecord, null, 2));
    await rm(releasedPath, { force: true });
    const missingRead = await fetch(base + "/api/draws");
    assert.equal(missingRead.status, 200, "PostgreSQL immutable release record must survive local release-file loss");
    const durableDraw = (await missingRead.json()).find(item => item.round === "20261229");
    assert.equal(durableDraw.releaseVersion, 1);
    assert.deepEqual(durableDraw.mainNumbers, [3, 8, 16, 22, 31, 45]);
  } finally {
    api?.kill("SIGTERM");
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
    if (rootPool) {
      await rootPool.query('DROP SCHEMA IF EXISTS "' + schemaName + '" CASCADE').catch(() => {});
      await rootPool.end().catch(() => {});
    }
    await rm(root, { recursive: true, force: true });
  }
});
