import { createHash, timingSafeEqual } from "node:crypto";

const HASH_LENGTH = 32;

function mgf1(seed, length) {
  const blocks = [];
  for (let counter = 0, produced = 0; produced < length; counter++) {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(counter);
    const block = createHash("sha256").update(seed).update(count).digest();
    blocks.push(block);
    produced += block.length;
  }
  const combined = Buffer.concat(blocks);
  for (const block of blocks) block.fill(0);
  const result = Buffer.from(combined.subarray(0, length));
  combined.fill(0);
  return result;
}

/**
 * Decode RSAES-OAEP with SHA-256 and an empty label after the RSA private
 * operation has been performed inside the PKCS#11 token.
 *
 * The token never exports the private key. This software OAEP decoding path
 * exists because SoftHSM 2.6.1 rejects CKM_RSA_PKCS_OAEP parameters, while
 * still supporting the raw CKM_RSA_X_509 private operation.
 */
export function decodeRsaOaepSha256(encodedMessage) {
  if (!Buffer.isBuffer(encodedMessage) || encodedMessage.length < (2 * HASH_LENGTH + 2)) {
    throw new Error("RSA-OAEP decoding failed");
  }

  let seed;
  let seedMask;
  let dbMask;
  let db;
  try {
    const leadingByte = encodedMessage[0];
    const maskedSeed = encodedMessage.subarray(1, 1 + HASH_LENGTH);
    const maskedDb = encodedMessage.subarray(1 + HASH_LENGTH);
    seedMask = mgf1(maskedDb, HASH_LENGTH);
    seed = Buffer.alloc(HASH_LENGTH);
    for (let i = 0; i < HASH_LENGTH; i++) seed[i] = maskedSeed[i] ^ seedMask[i];

    dbMask = mgf1(seed, maskedDb.length);
    db = Buffer.alloc(maskedDb.length);
    for (let i = 0; i < maskedDb.length; i++) db[i] = maskedDb[i] ^ dbMask[i];

    const expectedLabelHash = createHash("sha256").update(Buffer.alloc(0)).digest();
    const actualLabelHash = db.subarray(0, HASH_LENGTH);
    const labelHashValid = actualLabelHash.length === HASH_LENGTH &&
      timingSafeEqual(actualLabelHash, expectedLabelHash);
    expectedLabelHash.fill(0);

    let delimiter = -1;
    let invalidPadding = false;
    for (let i = HASH_LENGTH; i < db.length; i++) {
      if (delimiter === -1) {
        if (db[i] === 1) delimiter = i;
        else if (db[i] !== 0) invalidPadding = true;
      }
    }

    if (leadingByte !== 0 || !labelHashValid || invalidPadding || delimiter < 0) {
      throw new Error("RSA-OAEP decoding failed");
    }
    return Buffer.from(db.subarray(delimiter + 1));
  } finally {
    seed?.fill(0);
    seedMask?.fill(0);
    dbMask?.fill(0);
    db?.fill(0);
  }
}
