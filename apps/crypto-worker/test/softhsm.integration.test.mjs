import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, writeFile, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { calculateCommitment, verifyOwnerSignature } from "../src/manifest.mjs";

test("SoftHSM end-to-end release waits for signed time and writes verified result", { skip: process.env.RUN_SOFTHSM_INTEGRATION !== "1" }, async () => {
  const root = await mkdtemp(join(tmpdir(), "planb-softhsm-"));
  const testClockPath = join(process.cwd(), "test", "test-clock.mjs");
  const tokenDir = join(root, "tokens");
  const confDir = join(root, "softhsm");
  const keysDir = join(root, "keys");
  const queueDir = join(root, "queue");
  const releasedDir = join(root, "released");
  await Promise.all([mkdir(tokenDir), mkdir(confDir), mkdir(keysDir), mkdir(queueDir), mkdir(releasedDir)]);
  const env = {
    ...process.env,
    SOFTHSM_PIN: "12345678",
    SOFTHSM_SO_PIN: "87654321",
    TOKEN_DIR: tokenDir,
    KEYS_DIR: keysDir,
    CONF_DIR: confDir,
    PKCS11_MODULE: process.env.PKCS11_MODULE || "/usr/lib/softhsm/libsofthsm2.so",
    PKCS11_TOKEN_LABEL: "planb-test",
    PKCS11_KEY_LABEL: "planb-draw-decrypt",
    PKCS11_KEY_ID: "01"
  };
  const run = (command, args, options = {}) => {
    const result = spawnSync(command, args, { cwd: process.cwd(), env, encoding: "utf8", ...options });
    if (result.status !== 0) throw new Error((result.stderr || result.stdout || "Command failed") + " (" + command + ")");
    return result.stdout;
  };

  try {
    run("bash", ["scripts/provision-softhsm.sh"]);
    run(process.execPath, ["scripts/generate-test-owner.mjs", keysDir]);
    const drawPath = join(root, "draw.json");
    const manifestPath = join(queueDir, "10001.json");
    await writeFile(drawPath, JSON.stringify({ round: "10001", mainNumbers: [3, 8, 16, 22, 31, 45], specialNumber: 19 }));
    // Keep the production 21:00 Asia/Taipei rule intact while accelerating
    // the integration test clock in child processes only.
    const nextTaipeiDay = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const releaseDate = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit"
    }).format(nextTaipeiDay);
    const releaseAtDate = new Date(releaseDate + "T21:00:00+08:00");
    assert.ok(releaseAtDate.getTime() > Date.now(), "test release must be in the future");
    const releaseAt = releaseAtDate.toISOString();
    run(process.execPath, ["--import", join(process.cwd(), "test", "test-clock-now-only.mjs"), "scripts/prepare-draw.mjs", drawPath, join(keysDir, "draw-encryption-public.pem"), join(keysDir, "test-owner-private.asc"), releaseAt, manifestPath], {
      env: { ...env, OWNER_TEST: "1", PLANB_TEST_CLOCK_BASE_MS: String(releaseAtDate.getTime() - 3500) }
    });
    const queuedManifest = JSON.parse(await readFile(manifestPath, "utf8"));
    assert.equal(Object.hasOwn(queuedManifest, "mainNumbers"), false);
    assert.equal(Object.hasOwn(queuedManifest, "specialNumber"), false);

    const workerEnv = {
      ...env,
      SOFTHSM2_CONF: join(confDir, "softhsm2.conf"),
      OWNER_PUBLIC_KEY_FILE: join(keysDir, "test-owner-public.asc"),
      OWNER_PUBLIC_KEY_FINGERPRINT: (await readFile(join(keysDir, "test-owner-public-fingerprint.txt"), "utf8")).trim(),
      QUEUE_DIR: queueDir,
      RELEASED_DIR: releasedDir,
      POLL_INTERVAL_MS: "250",
      PLANB_TEST_CLOCK_BASE_MS: String(releaseAtDate.getTime() - 3500)
    };
    const worker = spawn(process.execPath, ["--import", testClockPath, "src/worker.mjs"], {
      cwd: process.cwd(), env: workerEnv, stdio: "ignore"
    });
    try {
      const outputPath = join(releasedDir, "10001.json");
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 1000));
      await assert.rejects(() => readFile(outputPath));
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 4000));
      const released = JSON.parse(await readFile(outputPath, "utf8"));
      assert.deepEqual(released.mainNumbers, [3, 8, 16, 22, 31, 45]);
      assert.equal(released.specialNumber, 19);
      assert.equal(released.round, "10001");
      assert.equal(released.signedManifest.round, "10001");
      assert.equal(await verifyOwnerSignature(released.signedManifest, await readFile(join(keysDir, "test-owner-public.asc"), "utf8"), (await readFile(join(keysDir, "test-owner-public-fingerprint.txt"), "utf8")).trim()), true);
      assert.equal(released.commitment, calculateCommitment({ round: released.round, mainNumbers: released.mainNumbers, specialNumber: released.specialNumber, nonce: released.nonce }));
      const originalReleasedAt = released.releasedAt;
      worker.kill("SIGTERM");
      await new Promise((resolvePromise) => worker.once("exit", resolvePromise));

      // Simulate a crash after the release file was committed but before the
      // queue marker was renamed. A restarted Worker must recover idempotently.
      await rename(join(queueDir, "10001.json.released"), join(queueDir, "10001.json"));
      const recoveryWorker = spawn(process.execPath, ["--import", testClockPath, "src/worker.mjs"], {
        cwd: process.cwd(), env: workerEnv, stdio: "ignore"
      });
      try {
        let recovered = false;
        for (let i = 0; i < 40; i++) {
          try {
            await readFile(join(queueDir, "10001.json.released"), "utf8");
            await assert.rejects(() => readFile(join(queueDir, "10001.json")));
            recovered = true;
            break;
          } catch {}
          await new Promise((resolvePromise) => setTimeout(resolvePromise, 100));
        }
        assert.equal(recovered, true, "Worker did not recover the queue marker for an existing valid release");
        const recoveredRecord = JSON.parse(await readFile(outputPath, "utf8"));
        assert.equal(recoveredRecord.releasedAt, originalReleasedAt, "Recovery must not overwrite the original release record");
      } finally {
        recoveryWorker.kill("SIGTERM");
        await new Promise((resolvePromise) => recoveryWorker.once("exit", resolvePromise));
      }
    } finally {
      if (worker.exitCode === null) {
        worker.kill("SIGTERM");
        await new Promise((resolvePromise) => worker.once("exit", resolvePromise));
      }
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
