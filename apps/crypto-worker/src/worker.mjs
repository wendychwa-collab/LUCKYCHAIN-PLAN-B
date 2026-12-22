import { access, mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createSoftHsmDecryptor } from "./softhsm.mjs";
import { decryptEnvelope } from "./crypto.mjs";
import { calculateCommitment, validateDrawPayload, verifyOwnerSignature } from "./manifest.mjs";

const queueDir = resolve(process.env.QUEUE_DIR || "./data/queue");
const releasedDir = resolve(process.env.RELEASED_DIR || "./data/released");
const ownerPublicKeyFile = resolve(process.env.OWNER_PUBLIC_KEY_FILE || "./keys/test-owner-public.asc");
const pollMs = Math.max(250, Number(process.env.POLL_INTERVAL_MS || 1000));
const worker = createSoftHsmDecryptor({
  modulePath: process.env.PKCS11_MODULE,
  pin: process.env.SOFTHSM_PIN,
  keyLabel: process.env.PKCS11_KEY_LABEL || "planb-draw-decrypt",
  tokenLabel: process.env.PKCS11_TOKEN_LABEL || "planb-test"
});

async function processManifest(file) {
  const source = await readFile(join(queueDir, file), "utf8");
  const manifest = JSON.parse(source);
  const ownerPublicKey = process.env.OWNER_PUBLIC_KEY_ARMORED || await readFile(ownerPublicKeyFile, "utf8");
  await verifyOwnerSignature(manifest, ownerPublicKey, process.env.OWNER_PUBLIC_KEY_FINGERPRINT);
  const round = String(manifest.round || "");
  if (!/^\d{1,32}$/.test(round) || BigInt(round) <= 0n) throw new Error("Signed round identifier is invalid");
  const releaseAt = Date.parse(manifest.releaseAt);
  if (!Number.isFinite(releaseAt)) throw new Error("Signed releaseAt timestamp is invalid");
  if (Date.now() < releaseAt) return;
  if (manifest.envelope?.algorithm !== "RSA-OAEP-256+A256GCM") throw new Error("Unsupported encrypted envelope");
  const payload = decryptEnvelope(manifest.envelope, (wrapped) => worker.decrypt(wrapped));
  const validated = validateDrawPayload(payload, String(manifest.round));
  const commitment = calculateCommitment(validated);
  if (manifest.commitment?.algorithm !== "SHA-256" || commitment !== manifest.commitment?.value) throw new Error("Draw commitment does not match decrypted payload");

  const released = {
    schema: "planb.released-draw.v1",
    project: manifest.project,
    round: validated.round,
    mainNumbers: validated.mainNumbers,
    specialNumber: validated.specialNumber,
    nonce: validated.nonce,
    commitment,
    scheduledAt: manifest.releaseAt,
    releasedAt: new Date().toISOString(),
    signedManifest: manifest
  };
  await mkdir(releasedDir, { recursive: true, mode: 0o700 });
  const outputPath = join(releasedDir, validated.round + ".json");
  try { await access(outputPath); throw new Error("This round has already been released; duplicate manifest refused"); }
  catch (error) { if (error?.code !== "ENOENT") throw error; }
  const tempPath = outputPath + ".tmp";
  await writeFile(tempPath, JSON.stringify(released, null, 2), { flag: "wx", mode: 0o600 });
  await rename(tempPath, outputPath);
  await rename(join(queueDir, file), join(queueDir, file + ".released"));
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
      try { await processManifest(file); }
      catch (error) {
        // Keep the encrypted manifest for retry on transient HSM or filesystem failures.
        // Invalid signatures and malformed payloads remain encrypted and are never published.
        console.error("Pending/rejected " + file + ": " + error.message);
      }
    }
  } finally { ticking = false; }
}

worker.ready();
if (typeof process.send === "function") process.send({ type: "ready" });
console.log("PLAN B isolated crypto worker ready; SoftHSM token session is open.");
await tick();
setInterval(() => { void tick().catch((error) => console.error("Worker tick failed:", error.message)); }, pollMs);

process.on("SIGTERM", () => { worker.close(); process.exit(0); });
process.on("SIGINT", () => { worker.close(); process.exit(0); });
