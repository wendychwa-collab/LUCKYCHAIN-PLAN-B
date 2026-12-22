import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, privateDecrypt, publicEncrypt, constants, randomBytes } from "node:crypto";
import { decodeRsaOaepSha256 } from "../src/rsa-oaep.mjs";

test("OAEP-SHA256 decoding recovers content after a raw RSA private operation", () => {
  const pair = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" }
  });
  const contentKey = randomBytes(32);
  const wrapped = publicEncrypt({
    key: pair.publicKey,
    padding: constants.RSA_PKCS1_OAEP_PADDING,
    oaepHash: "sha256"
  }, contentKey);
  const encodedMessage = privateDecrypt({
    key: pair.privateKey,
    padding: constants.RSA_NO_PADDING
  }, wrapped);
  assert.deepEqual(decodeRsaOaepSha256(encodedMessage), contentKey);
});

test("OAEP-SHA256 decoder rejects malformed encoded messages", () => {
  assert.throws(() => decodeRsaOaepSha256(Buffer.alloc(64)), /RSA-OAEP decoding failed/);
  const pair = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" }
  });
  const wrapped = publicEncrypt({
    key: pair.publicKey,
    padding: constants.RSA_PKCS1_OAEP_PADDING,
    oaepHash: "sha256"
  }, Buffer.alloc(32, 0x5a));
  const encodedMessage = privateDecrypt({
    key: pair.privateKey,
    padding: constants.RSA_NO_PADDING
  }, wrapped);
  encodedMessage[encodedMessage.length - 1] ^= 0xff;
  assert.throws(() => decodeRsaOaepSha256(encodedMessage), /RSA-OAEP decoding failed/);
});
