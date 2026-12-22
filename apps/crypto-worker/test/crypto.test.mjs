import test from "node:test";
import assert from "node:assert/strict";
import { createCipheriv, generateKeyPairSync, privateDecrypt, publicEncrypt, randomBytes, constants } from "node:crypto";
import { decryptEnvelope } from "../src/crypto.mjs";

test("hybrid envelope decrypts with the matching RSA private key", () => {
  const pair = generateKeyPairSync("rsa", { modulusLength: 3072, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
  const contentKey = randomBytes(32);
  const iv = randomBytes(12);
  const plaintext = Buffer.from(JSON.stringify({ round: "test-1", mainNumbers: [1, 2, 3, 4, 5, 6], specialNumber: 7 }));
  const cipher = createCipheriv("aes-256-gcm", contentKey, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const wrappedKey = publicEncrypt({ key: pair.publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, contentKey);
  const envelope = { algorithm: "RSA-OAEP-256+A256GCM", wrappedKey: wrappedKey.toString("base64"), iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), ciphertext: ciphertext.toString("base64") };
  const clear = decryptEnvelope(envelope, (encoded) => privateDecrypt({ key: pair.privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, Buffer.from(encoded, "base64")));
  assert.deepEqual(clear, JSON.parse(plaintext.toString("utf8")));
  const wrongPair = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
  assert.throws(() => decryptEnvelope(envelope, (encoded) => privateDecrypt({ key: wrongPair.privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, Buffer.from(encoded, "base64"))));
});

test("hybrid envelope rejects tampering", () => {
  const pair = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
  const contentKey = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", contentKey, iv);
  const ciphertext = Buffer.concat([cipher.update("test"), cipher.final()]);
  const wrappedKey = publicEncrypt({ key: pair.publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, contentKey);
  const envelope = { algorithm: "RSA-OAEP-256+A256GCM", wrappedKey: wrappedKey.toString("base64"), iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), ciphertext: Buffer.from(ciphertext).toString("base64") };
  envelope.tag = Buffer.alloc(16).toString("base64");
  assert.throws(() => decryptEnvelope(envelope, (encoded) => privateDecrypt({ key: pair.privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, Buffer.from(encoded, "base64"))));
});
