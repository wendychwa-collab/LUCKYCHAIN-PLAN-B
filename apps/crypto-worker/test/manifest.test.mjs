import test from "node:test";
import assert from "node:assert/strict";
import { generateKey } from "openpgp";
import * as openpgp from "openpgp";
import { calculateCommitment, canonicalJson, validateDrawPayload, verifyOwnerSignature, PROJECT_ID, MANIFEST_SCHEMA } from "../src/manifest.mjs";

test("canonical JSON is stable across object key order", () => {
  assert.equal(canonicalJson({ b: 2, a: 1 }), canonicalJson({ a: 1, b: 2 }));
});

test("draw validation requires seven unique numbers and a random nonce", () => {
  const valid = { round: "1001", mainNumbers: [1, 2, 3, 4, 5, 6], specialNumber: 7, nonce: "a".repeat(64) };
  assert.equal(validateDrawPayload(valid, "1001").specialNumber, 7);
  assert.throws(() => validateDrawPayload({ ...valid, specialNumber: 6 }, "1001"), /distinct special number/);
  assert.throws(() => validateDrawPayload(valid, "1002"), /round/);
});

test("commitment changes if any draw field or nonce changes", () => {
  const payload = { round: "1001", mainNumbers: [1, 2, 3, 4, 5, 6], specialNumber: 7, nonce: "b".repeat(64) };
  const first = calculateCommitment(payload);
  assert.equal(first.length, 64);
  assert.notEqual(first, calculateCommitment({ ...payload, specialNumber: 8 }));
});

test("OWNER detached signature verifies and rejects tampering", async () => {
  const pair = await generateKey({ type: "ecc", curve: "ed25519", userIDs: [{ name: "test" }], format: "armored" });
  const unsigned = { schema: MANIFEST_SCHEMA, project: PROJECT_ID, round: "1001", releaseAt: "2030-01-01T00:00:00.000Z" };
  const message = await openpgp.createMessage({ text: canonicalJson(unsigned) });
  const privateKey = await openpgp.readPrivateKey({ armoredKey: pair.privateKey });
  const signature = await openpgp.sign({ message, signingKeys: privateKey, detached: true, format: "armored" });
  const manifest = { ...unsigned, signature: { algorithm: "OpenPGP-detached", armored: signature } };
  const publicKey = await openpgp.readKey({ armoredKey: pair.publicKey });
  const fingerprint = publicKey.getFingerprint().toUpperCase();
  assert.equal(await verifyOwnerSignature(manifest, pair.publicKey, fingerprint), true);
  await assert.rejects(() => verifyOwnerSignature(manifest, pair.publicKey, "00".repeat(20)), /fingerprint/);
  await assert.rejects(() => verifyOwnerSignature({ ...manifest, round: "1002" }, pair.publicKey, fingerprint));
});
