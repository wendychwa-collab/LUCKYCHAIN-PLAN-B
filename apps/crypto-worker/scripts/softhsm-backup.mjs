import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import { createSoftHsmBackupStore } from "../../api/src/postgres-backup-store.mjs";
import { canonicalJson, createFileManifest, verifyArchiveManifest } from "../../api/src/backup-file-manifest.mjs";
import { assertSafeTree, restoreArchiveSafely, validateArchive } from "../../api/src/backup-archive.mjs";

const mode = process.argv[2];
const dataDir = resolve(process.argv[3] || process.env.PLANB_PERSISTENT_DIR || "/var/data");
const keyHex = String(process.env.SOFTHSM_BACKUP_KEY || "");
if (!/^[a-fA-F0-9]{64}$/.test(keyHex)) throw new Error("SOFTHSM_BACKUP_KEY must be a 32-byte hex secret");
const key = Buffer.from(keyHex, "hex");
const keyFingerprint = createHash("sha256").update(key).digest("hex");
const store = await createSoftHsmBackupStore();

function runTar(args, input = null, collectStdout = false) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn("tar", args, { stdio: ["pipe", collectStdout ? "pipe" : "ignore", "pipe"] });
    const stdout = [];
    const stderr = [];
    child.stdout?.on("data", chunk => stdout.push(chunk));
    child.stderr.on("data", chunk => stderr.push(chunk));
    child.once("error", reject);
    child.once("close", code => {
      if (code !== 0) return reject(new Error("tar failed: " + Buffer.concat(stderr).toString("utf8").slice(0, 1000)));
      resolvePromise(Buffer.concat(stdout));
    });
    if (input) child.stdin.end(input);
    else child.stdin.end();
  });
}

async function archiveToken() {
  const required = ["tokens", "softhsm", "keys", "plan-b.json", "admin-auth.json"];
  const optional = ["queue", "released", "audit.ndjson"];
  for (const path of required) await stat(resolve(dataDir, path));
  const entries = [...required];
  for (const path of optional) {
    try { await stat(resolve(dataDir, path)); entries.push(path); }
    catch (error) { if (error?.code !== "ENOENT") throw error; }
  }
  await assertSafeTree(dataDir, entries);
  const archive = await runTar(["-czf", "-", "-C", dataDir, ...entries], null, true);
  if (!archive.length) throw new Error("SoftHSM and application-state archive is empty");
  await validateArchive(archive);
  const manifest = await createFileManifest(dataDir, entries);
  await verifyArchiveManifest(archive, manifest);
  return { archive, manifest };
}

try {
  if (mode === "restore") {
    const result = await store.pool.query(
      "SELECT ciphertext,iv,auth_tag,key_fingerprint,archive_sha256,file_manifest,manifest_version FROM softhsm_backup WHERE singleton = TRUE"
    );
    if (!result.rowCount) {
      process.stdout.write("RESTORED=0\\n");
    } else {
      const row = result.rows[0];
      if (row.key_fingerprint !== keyFingerprint) throw new Error("SoftHSM backup key fingerprint does not match the configured secret");
      const manifestBytes = Buffer.from(canonicalJson(row.file_manifest));
      const decipher = createDecipheriv("aes-256-gcm", key, row.iv);
      decipher.setAAD(manifestBytes);
      decipher.setAuthTag(row.auth_tag);
      const archive = Buffer.concat([decipher.update(row.ciphertext), decipher.final()]);
      if (createHash("sha256").update(archive).digest("hex") !== row.archive_sha256) {
        throw new Error("SoftHSM backup archive integrity check failed");
      }
      if (row.manifest_version !== 1) throw new Error("Unsupported SoftHSM backup manifest version");
      await validateArchive(archive);
      const verified = await verifyArchiveManifest(archive, row.file_manifest);
      process.stdout.write("MANIFEST_FILES_VERIFIED=" + verified.fileCount + "\\n");
      await restoreArchiveSafely(archive, dataDir);
      process.stdout.write("RESTORED=1\\n");
    }
  } else if (mode === "save") {
    for (const path of ["tokens", "softhsm", "keys"]) await stat(resolve(dataDir, path));
    const { archive, manifest } = await archiveToken();
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from(canonicalJson(manifest)));
    const ciphertext = Buffer.concat([cipher.update(archive), cipher.final()]);
    const authTag = cipher.getAuthTag();
    const archiveSha256 = createHash("sha256").update(archive).digest("hex");
    const saved = await store.pool.query(
      `INSERT INTO softhsm_backup(singleton,ciphertext,iv,auth_tag,key_fingerprint,archive_sha256,file_manifest,manifest_version)
       VALUES (TRUE,$1,$2,$3,$4,$5,$6::jsonb,1)
       ON CONFLICT (singleton) DO NOTHING
       RETURNING singleton`,
      [ciphertext, iv, authTag, keyFingerprint, archiveSha256, JSON.stringify(manifest)]
    );
    if (!saved.rowCount) {
      const existing = await store.pool.query(
        "SELECT archive_sha256 FROM softhsm_backup WHERE singleton = TRUE"
      );
      if (existing.rows[0]?.archive_sha256 !== archiveSha256) {
        throw new Error("An existing SoftHSM backup is protected; refusing to overwrite it. Use a separately reviewed versioned-backup procedure.");
      }
      process.stdout.write("BACKUP_ALREADY_CURRENT=1\\n");
    } else {
      process.stdout.write("BACKUP_SAVED=1\\n");
      process.stdout.write("MANIFEST_FILES=" + manifest.fileCount + "\\n");
    }
  } else {
    throw new Error("Usage: softhsm-backup.mjs restore|save [data-directory]");
  }
} finally {
  key.fill(0);
  await store.close();
}
