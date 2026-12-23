import { mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { createDecryptor } from "./decryptor.mjs";
import { decryptEnvelope } from "./crypto.mjs";
import { calculateCommitment, validateDrawPayload, verifyOwnerSignature } from "./manifest.mjs";
import { createPostgresStore } from "../../api/src/postgres-store.mjs";

const queueDir = resolve(process.env.QUEUE_DIR || "./data/queue");
const releasedDir = resolve(process.env.RELEASED_DIR || "./data/released");
const ownerPublicKeyFile = resolve(process.env.OWNER_PUBLIC_KEY_FILE || "./keys/test-owner-public.asc");
const pollMs = Math.max(250, Number(process.env.POLL_INTERVAL_MS || 1000));
const worker = createDecryptor({
  modulePath: process.env.PKCS11_MODULE,
  pin: process.env.SOFTHSM_PIN,
  keyLabel: process.env.PKCS11_KEY_LABEL || "planb-draw-decrypt",
  tokenLabel: process.env.PKCS11_TOKEN_LABEL || "planb-test"
});
const retryState = new Map();
const postgresStore = process.env.DATABASE_URL
  ? await createPostgresStore({
      legacyStatePath: process.env.PLANB_DATA_FILE || "./data/plan-b.json",
      defaultState: {
        settings: { brandName: "LUCKYCHAIN", pgpPublicKey: "", drawTime: "21:00", timezone: "Asia/Shanghai" },
        draws: [], payments: [], tickets: [], settlements: []
      }
    })
  : null;

async function getOwnerPublicKey() {
  return process.env.OWNER_PUBLIC_KEY_ARMORED || readFile(ownerPublicKeyFile, "utf8");
}

async function recoverExistingRelease(file, manifest, round, ownerPublicKey) {
  const version = Number(manifest.releaseVersion || 1);
  const outputPath = join(releasedDir, version > 1 ? round + ".v" + version + ".json" : round + ".json");
  let released;
  try {
    released = JSON.parse(await readFile(outputPath, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }

  await verifyOwnerSignature(released?.signedManifest, ownerPublicKey, process.env.OWNER_PUBLIC_KEY_FINGERPRINT);
  const releasedPayload = validateDrawPayload(released, round);
  const calculated = calculateCommitment(releasedPayload);
  const sameSignedManifest =
    released.signedManifest?.signature?.armored === manifest.signature?.armored &&
    String(released.signedManifest?.round) === round &&
    released.signedManifest?.commitment?.value === manifest.commitment?.value &&
    released.signedManifest?.releaseAt === manifest.releaseAt;

  if (!sameSignedManifest ||
      Number(released.releaseVersion || 1) !== version ||
      String(released.round) !== round ||
      released.scheduledAt !== manifest.releaseAt ||
      released.commitment !== calculated ||
      calculated !== manifest.commitment?.value) {
    throw new Error("Existing release does not match the signed queue manifest; refusing recovery");
  }

  if (postgresStore) await postgresStore.withAdvisoryLock(async () => {
    await postgresStore.saveReleaseRecord(round, version, released);
    const outcome = await postgresStore.reconcileRound(round, version, released);
    console.log("Recovered release and reconciled tickets:", outcome);
  });
  await rename(join(queueDir, file), join(queueDir, file + ".released"));
  console.log("Recovered queue marker for already released draw " + round);
  return true;
}

async function processManifest(file) {
  const queuePath = join(queueDir, file);
  const source = await readFile(queuePath, "utf8");
  const manifest = JSON.parse(source);
  const ownerPublicKey = await getOwnerPublicKey();
  await verifyOwnerSignature(manifest, ownerPublicKey, process.env.OWNER_PUBLIC_KEY_FINGERPRINT);

  const round = String(manifest.round || "");
  if (!/^\d{1,32}$/.test(round) || BigInt(round) <= 0n) throw new Error("Signed round identifier is invalid");
  const releaseAt = Date.parse(manifest.releaseAt);
  if (!Number.isFinite(releaseAt)) throw new Error("Signed releaseAt timestamp is invalid");
  const releaseVersion = Number(manifest.releaseVersion || 1);
  if (!Number.isInteger(releaseVersion) || releaseVersion < 1 ||
      (releaseVersion === 1 && manifest.supersedesVersion != null) ||
      (releaseVersion > 1 && Number(manifest.supersedesVersion) !== releaseVersion - 1)) {
    throw new Error("Signed draw release version or superseded version is invalid");
  }

  if (await recoverExistingRelease(file, manifest, round, ownerPublicKey)) return;
  if (Date.now() < releaseAt) return;
  if (manifest.envelope?.algorithm !== "RSA-OAEP-256+A256GCM") throw new Error("Unsupported encrypted envelope");

  const payload = decryptEnvelope(manifest.envelope, (wrapped) => worker.decrypt(wrapped));
  const validated = validateDrawPayload(payload, round);
  const commitment = calculateCommitment(validated);
  if (manifest.commitment?.algorithm !== "SHA-256" || commitment !== manifest.commitment?.value) {
    throw new Error("Draw commitment does not match decrypted payload");
  }

  const released = {
    schema: "planb.released-draw.v1",
    project: manifest.project,
    round: validated.round,
    releaseVersion,
    supersedesVersion: releaseVersion > 1 ? releaseVersion - 1 : null,
    mainNumbers: validated.mainNumbers,
    specialNumber: validated.specialNumber,
    nonce: validated.nonce,
    commitment,
    scheduledAt: manifest.releaseAt,
    releasedAt: new Date().toISOString(),
    signedManifest: manifest
  };

  await mkdir(releasedDir, { recursive: true, mode: 0o700 });
  const outputPath = join(releasedDir, releaseVersion > 1
    ? validated.round + ".v" + releaseVersion + ".json"
    : validated.round + ".json");
  const tempPath = outputPath + ".tmp-" + randomUUID();
  try {
    await writeFile(tempPath, JSON.stringify(released, null, 2), { flag: "wx", mode: 0o600 });
    await rename(tempPath, outputPath);
  } finally {
    await unlink(tempPath).catch(() => {});
  }
  if (postgresStore) await postgresStore.withAdvisoryLock(async () => {
    await postgresStore.saveReleaseRecord(validated.round, releaseVersion, released);
    const outcome = await postgresStore.reconcileRound(validated.round, releaseVersion, released);
    console.log("Automatically reconciled released draw:", outcome);
  });
  await rename(queuePath, queuePath + ".released");
  console.log("Released scheduled draw " + validated.round);
}

let ticking = false;
async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    await mkdir(queueDir, { recursive: true, mode: 0o700 });
    await mkdir(releasedDir, { recursive: true, mode: 0o700 });
    for (const file of (await readdir(queueDir)).filter((name) => name.endsWith(".json")).sort()) {
      const retry = retryState.get(file);
      if (retry && retry.nextAt > Date.now()) continue;
      try {
        await processManifest(file);
        retryState.delete(file);
      } catch (error) {
        const attempt = (retry?.attempt || 0) + 1;
        const delayMs = Math.min(60_000, pollMs * (2 ** Math.min(attempt, 8)));
        retryState.set(file, { attempt, nextAt: Date.now() + delayMs });
        console.error("Pending/rejected " + file + "; retry " + attempt + " in " + delayMs + "ms: " + error.message);
      }
    }
  } finally {
    ticking = false;
  }
}

if (postgresStore) {
  const restored = await postgresStore.restoreQueuedFiles(queueDir);
  console.log("Restored " + restored + " queued draw manifest(s) from PostgreSQL.");
}
worker.ready();
if (typeof process.send === "function") process.send({ type: "ready" });
console.log("PLAN B isolated crypto worker ready; SoftHSM token session is open.");
await tick();

async function shutdown() {
  clearInterval(timer);
  worker.close();
  await postgresStore?.close().catch(() => {});
  process.exit(0);
}
const timer = setInterval(() => { void tick().catch((error) => console.error("Worker tick failed:", error.message)); }, pollMs);
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
