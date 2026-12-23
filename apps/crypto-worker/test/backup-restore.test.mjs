import test from "node:test";
import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { restoreArchiveSafely, validateArchive, validateArchiveEntries } from "../../api/src/backup-archive.mjs";
import { assertBackupKeyFingerprint, canonicalJson, createFileManifest, verifyArchiveManifest } from "../../api/src/backup-file-manifest.mjs";

function runTar(args, input = null, collectStdout = false) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn("tar", args, { stdio: ["pipe", collectStdout ? "pipe" : "ignore", "pipe"] });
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
  return { iv, ciphertext, authTag: cipher.getAuthTag(), sha256: createHash("sha256").update(archive).digest("hex") };
}

function decryptArchive(encrypted, key) {
  const decipher = createDecipheriv("aes-256-gcm", key, encrypted.iv);
  decipher.setAuthTag(encrypted.authTag);
  const archive = Buffer.concat([decipher.update(encrypted.ciphertext), decipher.final()]);
  assert.equal(createHash("sha256").update(archive).digest("hex"), encrypted.sha256, "archive SHA-256 mismatch");
  return archive;
}

async function makeSyntheticArchive(root) {
  const source = join(root, "source");
  for (const dir of ["tokens", "softhsm", "keys"]) await mkdir(join(source, dir), { recursive: true });
  await writeFile(join(source, "tokens", "token.db"), "synthetic-token-material");
  await writeFile(join(source, "softhsm", "softhsm2.conf"), "directories.tokendir = tokens");
  await writeFile(join(source, "keys", "plan-b.asc"), "synthetic-pgp-key");
  await writeFile(join(source, "plan-b.json"), JSON.stringify({ draws: [{ round: "SYNTH-001" }] }));
  await writeFile(join(source, "admin-auth.json"), JSON.stringify({ admins: [{ id: "synthetic-admin" }] }));
  return runTar(["-czf", "-", "-C", source, "tokens", "softhsm", "keys", "plan-b.json", "admin-auth.json"], null, true);
}

test("synthetic encrypted archive validates and restores without overwriting", async t => {
  const root = await mkdtemp(join(tmpdir(), "planb-backup-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const target = join(root, "restored");
  const archive = await makeSyntheticArchive(root);
  const key = randomBytes(32);
  const encrypted = encryptArchive(archive, key);
  const plaintext = decryptArchive(encrypted, key);
  assert.deepEqual((await validateArchive(plaintext)).sort(), ["admin-auth.json", "keys", "plan-b.json", "softhsm", "tokens"].sort());
  await restoreArchiveSafely(plaintext, target);
  assert.equal(await readFile(join(target, "plan-b.json"), "utf8"), JSON.stringify({ draws: [{ round: "SYNTH-001" }] }));
  assert.equal(await readFile(join(target, "admin-auth.json"), "utf8"), JSON.stringify({ admins: [{ id: "synthetic-admin" }] }));
  assert.equal(await readFile(join(target, "tokens", "token.db"), "utf8"), "synthetic-token-material");
});

test("archive path traversal, absolute paths and unexpected roots are rejected", () => {
  const base = [
    { name: "tokens/", type: "d" }, { name: "softhsm/", type: "d" }, { name: "keys/", type: "d" },
    { name: "plan-b.json", type: "-" }, { name: "admin-auth.json", type: "-" }
  ];
  assert.throws(() => validateArchiveEntries([...base, { name: "../escape", type: "-" }]), /unsafe|canonical/i);
  assert.throws(() => validateArchiveEntries([...base, { name: "/tmp/escape", type: "-" }]), /unsafe/i);
  assert.throws(() => validateArchiveEntries([...base, { name: "unexpected/file", type: "-" }]), /unexpected/i);
});

test("archive symlinks, hardlinks and special files are rejected", () => {
  const base = [
    { name: "tokens/", type: "d" }, { name: "softhsm/", type: "d" }, { name: "keys/", type: "d" },
    { name: "plan-b.json", type: "-" }, { name: "admin-auth.json", type: "-" }
  ];
  assert.throws(() => validateArchiveEntries([...base, { name: "tokens/link", type: "l" }]), /link or special/i);
  assert.throws(() => validateArchiveEntries([...base, { name: "tokens/hardlink", type: "h" }]), /link or special/i);
});

test("restore refuses to overwrite any existing state file", async t => {
  const root = await mkdtemp(join(tmpdir(), "planb-restore-protect-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const target = join(root, "target");
  await mkdir(target, { recursive: true });
  await writeFile(join(target, "admin-auth.json"), "preserve-existing-admin");
  const archive = await makeSyntheticArchive(root);
  await assert.rejects(() => restoreArchiveSafely(archive, target), /refused to overwrite/i);
  assert.equal(await readFile(join(target, "admin-auth.json"), "utf8"), "preserve-existing-admin");
  await assert.rejects(() => readFile(join(target, "plan-b.json"), "utf8"), { code: "ENOENT" });
});

test("corrupted ciphertext and wrong backup keys are rejected", () => {
  const key = randomBytes(32);
  const encrypted = encryptArchive(Buffer.from("synthetic archive"), key);
  const corrupted = { ...encrypted, ciphertext: Buffer.from(encrypted.ciphertext) };
  corrupted.ciphertext[0] ^= 0x01;
  assert.throws(() => decryptArchive(corrupted, key));
  assert.throws(() => decryptArchive(encrypted, randomBytes(32)));
});

test("archive digest mismatch is rejected after authenticated decryption", () => {
  const key = randomBytes(32);
  const encrypted = encryptArchive(Buffer.from("synthetic archive"), key);
  encrypted.sha256 = "0".repeat(64);
  assert.throws(() => decryptArchive(encrypted, key), /SHA-256 mismatch/);
});

test("file manifest verifies count, relative paths, sizes and SHA-256", async t => {
  const root = await mkdtemp(join(tmpdir(), "planb-file-manifest-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, "source");
  await mkdir(join(source, "tokens"), { recursive: true });
  await mkdir(join(source, "softhsm"), { recursive: true });
  await mkdir(join(source, "keys"), { recursive: true });
  await writeFile(join(source, "tokens", "token.db"), "token-fixture");
  await writeFile(join(source, "softhsm", "config"), "config-fixture");
  await writeFile(join(source, "keys", "key.pub"), "public-fixture");
  await writeFile(join(source, "plan-b.json"), "{}");
  await writeFile(join(source, "admin-auth.json"), "{}");
  const entries = ["tokens", "softhsm", "keys", "plan-b.json", "admin-auth.json"];
  const manifest = await createFileManifest(source, entries);
  const archive = await runTar(["-czf", "-", "-C", source, ...entries], null, true);
  assert.equal(manifest.fileCount, 5);
  assert.deepEqual(await verifyArchiveManifest(archive, manifest), { fileCount: 5, verified: true });
  const restored = join(root, "manifest-restored");
  await restoreArchiveSafely(archive, restored);
  assert.equal(await readFile(join(restored, "tokens", "token.db"), "utf8"), "token-fixture");
  assert.equal(await readFile(join(restored, "softhsm", "config"), "utf8"), "config-fixture");
  assert.equal(await readFile(join(restored, "keys", "key.pub"), "utf8"), "public-fixture");
  assert.equal(await readFile(join(restored, "plan-b.json"), "utf8"), "{}");
  assert.equal(await readFile(join(restored, "admin-auth.json"), "utf8"), "{}");
  const tampered = structuredClone(manifest);
  tampered.files[0].sha256 = "0".repeat(64);
  await assert.rejects(() => verifyArchiveManifest(archive, tampered), /manifest mismatch/i);
  const wrongCount = { ...manifest, fileCount: manifest.fileCount + 1 };
  await assert.rejects(() => verifyArchiveManifest(archive, wrongCount), /manifest is missing or invalid/i);
});

test("manifest canonical JSON is stable when PostgreSQL JSONB changes object key order", () => {
  const first = { version: 1, fileCount: 1, files: [{ path: "keys/key", size: 3, sha256: "abc" }] };
  const reordered = { files: [{ sha256: "abc", size: 3, path: "keys/key" }], fileCount: 1, version: 1 };
  assert.equal(canonicalJson(first), canonicalJson(reordered));
});

test("backup key fingerprint matches only the configured key", () => {
  const key = randomBytes(32);
  const fingerprint = createHash("sha256").update(key).digest("hex");
  assert.equal(assertBackupKeyFingerprint(key, fingerprint), fingerprint);
  assert.throws(() => assertBackupKeyFingerprint(randomBytes(32), fingerprint), /fingerprint does not match/i);
});
