import { createDecipheriv } from "node:crypto";

export function decryptEnvelope(envelope, unwrapKey) {
  if (!envelope || envelope.algorithm !== "RSA-OAEP-256+A256GCM") throw new Error("Unsupported encrypted envelope algorithm");
  const key = unwrapKey(envelope.wrappedKey);
  if (!Buffer.isBuffer(key)) throw new Error("Unwrapped content key is invalid");
  try {
    if (key.length !== 32) throw new Error("Unwrapped content key is invalid");
    const iv = Buffer.from(envelope.iv, "base64");
    const tag = Buffer.from(envelope.tag, "base64");
    const ciphertext = Buffer.from(envelope.ciphertext, "base64");
    if (iv.length !== 12 || tag.length !== 16 || ciphertext.length < 1) throw new Error("Encrypted envelope fields are malformed");
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    try {
      return JSON.parse(plaintext.toString("utf8"));
    } finally {
      plaintext.fill(0);
    }
  } finally {
    key.fill(0);
  }
}
