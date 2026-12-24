import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHmac } from "node:crypto";

test("API hands an OWNER-signed encrypted draw to its managed SoftHSM Worker", { skip: process.env.RUN_SOFTHSM_INTEGRATION !== "1" }, async () => {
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
    PLANB_ADMIN_AUTH_FILE: join(root, "admin-auth.json"),
    PLANB_OWNER_USERNAME: "planb-api-test-owner",
    PLANB_OWNER_INITIAL_PASSWORD: "Initial-Owner-Password-2026!",
    PLANB_OWNER_DISPLAY_NAME: "PLAN B API Test Owner",
    PLANB_ADMIN_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64url")
  };

  const run = (command, args, options = {}) => {
    const result = spawnSync(command, args, { cwd: workerDir, env, encoding: "utf8", ...options });
    if (result.status !== 0) throw new Error((result.stderr || result.stdout || "Command failed") + " (" + command + ")");
    return result.stdout;
  };

  async function createOwnerCookie() {
    await fetch(base + "/api/v1/admin/bootstrap/status");
    const login = await fetch(base + "/api/v1/admin/auth/login", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "planb-api-test-owner", password: "Initial-Owner-Password-2026!" })
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie").split(";")[0];
    const changed = await fetch(base + "/api/v1/admin/auth/change-password", {
      method: "POST", headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ currentPassword: "Initial-Owner-Password-2026!", newPassword: "New-Strong-Owner-Password-2026!" })
    });
    assert.equal(changed.status, 200);
    const enrolled = await fetch(base + "/api/v1/admin/auth/mfa/enroll", {
      method: "POST", headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ label: "CI SoftHSM Owner authenticator" })
    });
    assert.equal(enrolled.status, 200);
    const factor = await enrolled.json();
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    let bits = 0, current = 0;
    const bytes = [];
    for (const char of factor.secret) {
      current = (current << 5) | alphabet.indexOf(char);
      bits += 5;
      if (bits >= 8) { bytes.push((current >>> (bits - 8)) & 255); bits -= 8; }
    }
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
    const digest = createHmac("sha1", Buffer.from(bytes)).update(counter).digest();
    const offset = digest[digest.length - 1] & 15;
    const binary = ((digest[offset] & 127) << 24) | ((digest[offset + 1] & 255) << 16) | ((digest[offset + 2] & 255) << 8) | (digest[offset + 3] & 255);
    const code = String(binary % 1_000_000).padStart(6, "0");
    const verified = await fetch(base + "/api/v1/admin/auth/mfa/verify", {
      method: "POST", headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ factorId: factor.factorId, code })
    });
    assert.equal(verified.status, 200);
    return cookie;
  }

  try {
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
    api = spawn(process.execPath, ["src/server.mjs"], {
      cwd: apiDir,
      env: {
        ...env,
        PORT: String(port),
        PLANB_DATA_FILE: dataFile,
        OWNER_PUBLIC_KEY_FILE: join(keysDir, "test-owner-public.asc"),
        OWNER_PUBLIC_KEY_FINGERPRINT: fingerprint,
        DRAW_ENCRYPTION_PUBLIC_KEY_FILE: join(keysDir, "draw-encryption-public.pem"),
        START_CRYPTO_WORKER: "true",
        NODE_OPTIONS: "--import=" + testClockPath,
        PLANB_TEST_CLOCK_BASE_MS: String(releaseAtDate.getTime() - 3500)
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
    const ownerCookie = await createOwnerCookie();

    const submit = await fetch(base + "/api/draws", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: ownerCookie },
      body: JSON.stringify({ manifest })
    });
    assert.equal(submit.status, 201, "API rejected signed manifest: " + await submit.text() + ". Diagnostics: " + apiOutput);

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

    const confirm = await fetch(base + "/api/draws/20261229/complete", { method: "POST", headers: { cookie: ownerCookie } });
    assert.equal(confirm.status, 200);
    assert.equal((await confirm.json()).status, "completed");

    const releasedPath = join(releasedDir, "20261229.json");
    const releasedRecord = JSON.parse(await readFile(releasedPath, "utf8"));
    const originalScheduledAt = releasedRecord.scheduledAt;
    releasedRecord.scheduledAt = new Date(Date.now() + 60_000).toISOString();
    await writeFile(releasedPath, JSON.stringify(releasedRecord, null, 2));
    const tamperedRead = await fetch(base + "/api/draws");
    assert.equal(tamperedRead.status, 500, "API must reject release metadata that differs from the signed manifest");

    releasedRecord.scheduledAt = originalScheduledAt;
    await writeFile(releasedPath, JSON.stringify(releasedRecord, null, 2));
    await rm(releasedPath, { force: true });
    const missingRead = await fetch(base + "/api/draws");
    assert.equal(missingRead.status, 500, "API must not report a completed draw when its verified release file is missing");
  } finally {
    api?.kill("SIGTERM");
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
    await rm(root, { recursive: true, force: true });
  }
});
