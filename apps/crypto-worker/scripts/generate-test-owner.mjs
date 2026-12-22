import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import * as openpgp from "openpgp";

const directory = resolve(process.argv[2] || "./keys");
await mkdir(directory, { recursive: true, mode: 0o700 });
const generated = await openpgp.generateKey({
  type: "ecc",
  curve: "ed25519",
  userIDs: [{ name: "PLAN B TEST OWNER" }],
  format: "armored"
});
await writeFile(resolve(directory, "test-owner-private.asc"), generated.privateKey, { flag: "wx", mode: 0o600 });
await writeFile(resolve(directory, "test-owner-public.asc"), generated.publicKey, { flag: "wx", mode: 0o644 });
const publicKey = await openpgp.readKey({ armoredKey: generated.publicKey });
await writeFile(resolve(directory, "test-owner-public-fingerprint.txt"), publicKey.getFingerprint().toUpperCase(), { flag: "wx", mode: 0o644 });
console.log("Generated disposable TEST OWNER key pair. Do not use it for real draws.");
