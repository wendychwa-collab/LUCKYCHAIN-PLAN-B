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

export function validateDrawPayload(payload, expectedRound) {
  if (!payload || typeof payload !== "object" || payload.round !== expectedRound) throw new Error("Draw payload round does not match signed manifest");
  const main = payload.mainNumbers;
  const special = payload.specialNumber;
  const numbers = [...(Array.isArray(main) ? main : []), special];
  if (main?.length !== 6 || numbers.some((n) => !Number.isInteger(n) || n < 1 || n > 49) || new Set(numbers).size !== 7) {
    throw new Error("Draw must contain six main numbers and one distinct special number from 1 to 49");
  }
  if (typeof payload.nonce !== "string" || !/^[a-f0-9]{64}$/i.test(payload.nonce)) throw new Error("Draw nonce must be 32 random bytes encoded as 64 hexadecimal characters");
  return { round: payload.round, mainNumbers: main, specialNumber: special, nonce: payload.nonce };
}

export function calculateCommitment(payload) {
  const committed = { project: PROJECT_ID, round: payload.round, mainNumbers: payload.mainNumbers, specialNumber: payload.specialNumber, nonce: payload.nonce };
  return createHash("sha256").update(canonicalJson(committed), "utf8").digest("hex");
}

export async function verifyOwnerSignature(manifest, ownerPublicKeyArmored, expectedFingerprint) {
  if (!manifest || manifest.schema !== MANIFEST_SCHEMA || manifest.project !== PROJECT_ID) throw new Error("Unsupported manifest schema or project identifier");
  if (!manifest.signature || manifest.signature.algorithm !== "OpenPGP-detached" || !manifest.signature.armored) throw new Error("Missing OWNER detached signature");
  const unsignedManifest = { ...manifest };
  delete unsignedManifest.signature;
  const publicKey = await openpgp.readKey({ armoredKey: ownerPublicKeyArmored });
  const expected = String(expectedFingerprint || "").replace(/\\s/g, "").toUpperCase();
  const actual = publicKey.getFingerprint().toUpperCase();
  if (!/^(?:[A-F0-9]{40}|[A-F0-9]{64})$/.test(expected) || actual !== expected) throw new Error("Pinned OWNER public-key fingerprint does not match");
  const detached = await openpgp.readSignature({ armoredSignature: manifest.signature.armored });
  const message = await openpgp.createMessage({ text: canonicalJson(unsignedManifest) });
  const result = await openpgp.verify({ message, signature: detached, verificationKeys: publicKey });
  const check = result.signatures?.[0];
  if (!check) throw new Error("OWNER signature is missing");
  await check.verified;
  return true;
}
