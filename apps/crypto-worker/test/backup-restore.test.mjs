// Isolated synthetic backup tests: no production token, user data or live secrets are used.
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import test from "node:test";

function runTar(args, input = null, collect = false) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn("tar", args, { stdio: ["pipe", collect ? "pipe" : "ignore", "pipe"] });
    const stdout = [];
    const stderr = [];
    child.stdout?.on("data", chunk => stdout.push(chunk));
    child.stderr.on("data", chunk => stderr.push(chunk));
    child.once("error", reject);
    child.once("close", code => code === 0
      ? resolvePromise(Buffer.concat(stdout))
      : reject(new Error(Buffer.concat(stderr).toString("utf8"))));
    if (input) child.stdin.end(input);
    else child.stdin.end();
  });
}

function encryptArchive(archive, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(archive), cipher.final()]);
  return { iv, ciphertext, tag: cipher.getAuthTag(), sha256: createHash("sha256").update(archive).digest("hex") };
}

function decryptArchive(record, key) {
  const decipher = createDecipheriv("aes-256-gcm", key, record.iv);
  decipher.setAuthTag(record.tag);
  const archive = Buffer.concat([decipher.update(record.ciphertext), decipher.final()]);
  const digest = createHash("sha256").update(archive).digest("hex");
  if (digest !== record.sha256) throw new Error("archive SHA-256 mismatch");
  return archive;
}

test("encrypted backup restores required SoftHSM and application files with matching SHA-256", async t => {
  const root = await mkdtemp(join(tmpdir(), "planb-backup-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, "source");
  const target = join(root, "restored");
  for (const dir of ["tokens", "softhsm", "keys"]) await mkdir(join(source, dir), { recursive: true });
  await writeFile(join(source, "tokens", "token.db"), "synthetic-token-material");
  await writeFile(join(source, "softhsm", "softhsm2.conf"), "directories.tokendir = tokens");
  await writeFile(join(source, "keys", "plan-b.asc"), "synthetic-pgp-key");
  await writeFile(join(source, "plan-b.json"), JSON.stringify({ draws: [{ round: "SYNTH-001" }] }));
  await writeFile(join(source, "admin-auth.json"), JSON.stringify({ admins: [{ id: "synthetic-admin" }] }));
  const entries = ["tokens", "softhsm", "keys", "plan-b.json", "admin-auth.json"];
  const archive = await runTar(["-czf", "-", "-C", source, ...entries], null, true);
  assert.ok(archive.length > 0);
  const key = randomBytes(32);
  const encrypted = encryptArchive(archive, key);
  assert.equal(createHash("sha256").update(decryptArchive(encrypted, key)).digest("hex"), encrypted.sha256);
  await mkdir(target, { recursive: true });
  await runTar(["-xzf", "-", "-C", target], decryptArchive(encrypted, key));
  for (const path of entries) await stat(resolve(target, path));
  assert.equal(await readFile(join(target, "plan-b.json"), "utf8"), await readFile(join(source, "plan-b.json"), "utf8"));
  assert.equal(await readFile(join(target, "admin-auth.json"), "utf8"), await readFile(join(source, "admin-auth.json"), "utf8"));
  assert.equal(await readFile(join(target, "tokens", "token.db"), "utf8"), "synthetic-token-material");
});

test("corrupted ciphertext is rejected by AES-256-GCM authentication", () => {
  const key = randomBytes(32);
  const encrypted = encryptArchive(Buffer.from("synthetic archive"), key);
  encrypted.ciphertext[0] ^= 0x01;
  assert.throws(() => decryptArchive(encrypted, key));
});

test("archive digest mismatch is rejected even when ciphertext authentication succeeds", () => {
  const key = randomBytes(32);
  const encrypted = encryptArchive(Buffer.from("synthetic archive"), key);
  encrypted.sha256 = "0".repeat(64);
  assert.throws(() => decryptArchive(encrypted, key), /SHA-256 mismatch/);
});

test("wrong backup key is rejected by authenticated decryption", () => {
  const encrypted = encryptArchive(Buffer.from("synthetic archive"), randomBytes(32));
  assert.throws(() => decryptArchive(encrypted, randomBytes(32)));
});
