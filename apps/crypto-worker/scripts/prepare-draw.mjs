import { createCipheriv, createHash, publicEncrypt, randomBytes, constants } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import * as openpgp from "openpgp";
import { calculateCommitment, canonicalJson, PROJECT_ID, MANIFEST_SCHEMA } from "../src/manifest.mjs";

const [inputPath, publicKeyPath, ownerPrivateKeyPath, releaseAtArg, outputPath] = process.argv.slice(2);
if (!inputPath || !publicKeyPath || !ownerPrivateKeyPath || !releaseAtArg || !outputPath) {
  throw new Error("Usage: node scripts/prepare-draw.mjs draw.json public.pem owner-private.asc YYYY-MM-DD manifest.json (21:00 GMT+8)");
}
// Accept YYYY-MM-DD and pin it to 21:00:00 Asia/Taipei (UTC+8), or an explicit ISO timestamp.
const releaseAt = /^\\d{4}-\\d{2}-\\d{2}$/.test(releaseAtArg)
  ? new Date(releaseAtArg + "T21:00:00+08:00")
  : new Date(releaseAtArg);
if (Number.isNaN(releaseAt.getTime()) || releaseAt.getTime() <= Date.now()) throw new Error("releaseAt must be a future timestamp");
const taipeiClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
}).formatToParts(releaseAt);
const clock = Object.fromEntries(taipeiClock.map(part => [part.type, part.value]));
if (clock.hour !== "21" || clock.minute !== "00" || clock.second !== "00") {
  throw new Error("Draw release must be scheduled for 21:00:00 Asia/Taipei (GMT+8).");
}

const input = JSON.parse(await readFile(resolve(inputPath), "utf8"));
const nonce = randomBytes(32).toString("hex");
const payload = { round: String(input.round), mainNumbers: input.mainNumbers, specialNumber: input.specialNumber, nonce };
const commitment = calculateCommitment(payload);
const contentKey = randomBytes(32);
const iv = randomBytes(12);
const cipher = createCipheriv("aes-256-gcm", contentKey, iv);
const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
const tag = cipher.getAuthTag();
const publicKey = await readFile(resolve(publicKeyPath));
const wrappedKey = publicEncrypt({
  key: publicKey,
  padding: constants.RSA_PKCS1_OAEP_PADDING,
  oaepHash: "sha256"
}, contentKey);

const unsignedManifest = {
  schema: MANIFEST_SCHEMA,
  project: PROJECT_ID,
  round: payload.round,
  releaseAt: releaseAt.toISOString(),
  commitment: { algorithm: "SHA-256", value: commitment },
  envelope: {
    algorithm: "RSA-OAEP-256+A256GCM",
    wrappedKey: wrappedKey.toString("base64"),
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ciphertext: ciphertext.toString("base64")
  }
};
const privateKeyArmored = await readFile(resolve(ownerPrivateKeyPath), "utf8");
const parsedPrivateKey = await openpgp.readPrivateKey({ armoredKey: privateKeyArmored });
const privateKey = parsedPrivateKey.isDecrypted()
  ? parsedPrivateKey
  : await openpgp.decryptKey({
      privateKey: parsedPrivateKey,
      passphrase: process.env.OWNER_PRIVATE_KEY_PASSPHRASE || ""
    });
const message = await openpgp.createMessage({ text: canonicalJson(unsignedManifest) });
const armoredSignature = await openpgp.sign({ message, signingKeys: privateKey, detached: true, format: "armored" });
const manifest = { ...unsignedManifest, signature: { algorithm: "OpenPGP-detached", armored: armoredSignature } };
await writeFile(resolve(outputPath), JSON.stringify(manifest, null, 2), { flag: "wx", mode: 0o600 });
contentKey.fill(0);
console.log("Signed encrypted draw manifest written. No private key was sent to a server.");
