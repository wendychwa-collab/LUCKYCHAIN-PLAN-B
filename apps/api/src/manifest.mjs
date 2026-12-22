import { createHash } from "node:crypto";
import * as openpgp from "openpgp";

export const PROJECT_ID = "LUCKYCHAIN-PLAN-B";
export const MANIFEST_SCHEMA = "planb.draw.v1";

export function canonicalJson(value) {
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonicalJson(value[key])).join(",") + "}";
  }
  return JSON.stringify(value);
}

export function calculateCommitment(payload) {
  const committed = {
    project: PROJECT_ID,
    round: String(payload.round),
    mainNumbers: payload.mainNumbers,
    specialNumber: payload.specialNumber,
    nonce: payload.nonce
  };
  return createHash("sha256").update(canonicalJson(committed), "utf8").digest("hex");
}

export async function verifyOwnerSignature(manifest, publicKeyArmored, expectedFingerprint) {
  if (!manifest || manifest.schema !== MANIFEST_SCHEMA || manifest.project !== PROJECT_ID) {
    throw new Error("Unsupported manifest schema or project identifier");
  }
  if (!manifest.signature || manifest.signature.algorithm !== "OpenPGP-detached" || typeof manifest.signature.armored !== "string") {
    throw new Error("Missing OWNER detached signature");
  }
  const publicKey = await openpgp.readKey({ armoredKey: publicKeyArmored });
  const expected = String(expectedFingerprint || "").replace(/\s/g, "").toUpperCase();
  const actual = publicKey.getFingerprint().toUpperCase();
  if (!/^(?:[A-F0-9]{40}|[A-F0-9]{64})$/.test(expected) || actual !== expected) {
    throw new Error("Pinned OWNER public-key fingerprint does not match");
  }
  const unsigned = { ...manifest };
  delete unsigned.signature;
  const detached = await openpgp.readSignature({ armoredSignature: manifest.signature.armored });
  const message = await openpgp.createMessage({ text: canonicalJson(unsigned) });
  const result = await openpgp.verify({ message, signature: detached, verificationKeys: publicKey });
  const check = result.signatures?.[0];
  if (!check) throw new Error("OWNER signature is missing");
  await check.verified;
  return true;
}

export function validateEncryptedManifest(manifest, { requireFuture = true } = {}) {
  if (!manifest || typeof manifest !== "object") throw new Error("Manifest must be an object");
  const round = String(manifest.round || "");
  if (!/^\d{1,32}$/.test(round) || BigInt(round) <= 0n) throw new Error("Signed round identifier is invalid");
  const releaseAt = Date.parse(manifest.releaseAt);
  if (!Number.isFinite(releaseAt) || (requireFuture && releaseAt <= Date.now())) throw new Error(requireFuture ? "Signed releaseAt must be a future timestamp" : "Signed releaseAt timestamp is invalid");
  if (manifest.commitment?.algorithm !== "SHA-256" || !/^[a-f0-9]{64}$/i.test(manifest.commitment.value || "")) {
    throw new Error("Draw commitment is invalid");
  }
  const envelope = manifest.envelope;
  if (envelope?.algorithm !== "RSA-OAEP-256+A256GCM") throw new Error("Unsupported encrypted envelope");
  const wrapped = Buffer.from(String(envelope.wrappedKey || ""), "base64");
  const iv = Buffer.from(String(envelope.iv || ""), "base64");
  const tag = Buffer.from(String(envelope.tag || ""), "base64");
  const ciphertext = Buffer.from(String(envelope.ciphertext || ""), "base64");
  if (wrapped.length < 256 || wrapped.length > 1024 || iv.length !== 12 || tag.length !== 16 || ciphertext.length < 1 || ciphertext.length > 65536) {
    throw new Error("Encrypted envelope fields are malformed");
  }
  return { round, releaseAt: new Date(releaseAt).toISOString(), commitment: manifest.commitment.value.toLowerCase() };
}
