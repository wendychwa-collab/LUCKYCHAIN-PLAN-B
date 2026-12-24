import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, stat, lstat, readdir } from "node:fs/promises";
import { resolve } from "node:path";

const mode = process.argv[2];
const dataDir = resolve(process.argv[3] || process.env.PLANB_PERSISTENT_DIR || "/var/data");
const keyHex = String(process.env.SOFTHSM_BACKUP_KEY || "");
if (!/^[a-fA-F0-9]{64}$/.test(keyHex)) throw new Error("SOFTHSM_BACKUP_KEY must be a 32-byte hex secret");
const key = Buffer.from(keyHex, "hex");
const keyFingerprint = createHash("sha256").update(key).digest("hex");
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required for encrypted SoftHSM backup storage");
const { Pool } = await import("pg");
const store = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 1,
  connectionTimeoutMillis: 10000,
  idleTimeoutMillis: 30000,
  keepAlive: true,
  ssl: process.env.PLANB_PG_SSL === "disable" ? false : { rejectUnauthorized: true },
  application_name: "luckychain-plan-b-softhsm-backup"
});
await store.query("SELECT 1");

function runTar(args, input = null, collectStdout = false) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn("tar", args, { stdio: ["pipe", collectStdout ? "pipe" : "ignore", "pipe"] });
    const stdout = [];
    const stderr = [];
    child.stdout?.on("data", chunk => stdout.push(chunk));
    child.stderr.on("data", chunk => stderr.push(chunk));
    child.on("error", reject);
    child.on("close", code => {
      if (code !== 0) return reject(new Error("tar failed: " + Buffer.concat(stderr).toString("utf8").slice(0, 1000)));
      resolvePromise(Buffer.concat(stdout));
    });
    if (input) child.stdin.end(input);
    else child.stdin.end();
  });
}

async function collectFileManifest(entries) {
  const manifest = [];
  async function visit(relativePath) {
    const absolutePath = resolve(dataDir, relativePath);
    const info = await lstat(absolutePath);
    const type = info.isDirectory() ? "directory" : info.isFile() ? "file" : info.isSymbolicLink() ? "symlink" : "other";
    manifest.push({ path: relativePath, type, size: info.size, mode: info.mode & 0o777 });
    if (info.isDirectory()) {
      const children = (await readdir(absolutePath)).sort();
      for (const child of children) await visit(relativePath + "/" + child);
    }
  }
  for (const entry of entries) await visit(entry);
  return manifest;
}

async function archiveToken() {
  // Keep key material and all application state together across ephemeral
  // container replacement. Never rotate the database backup from a partial
  // local filesystem snapshot.
  const required = ["tokens", "softhsm", "keys", "plan-b.json", "admin-auth.json"];
  const optional = ["queue", "released", "audit.ndjson"];
  for (const path of required) await stat(resolve(dataDir, path));
  const entries = [...required];
  for (const path of optional) {
    try { await stat(resolve(dataDir, path)); entries.push(path); }
    catch (error) { if (error?.code !== "ENOENT") throw error; }
  }
  const manifest = await collectFileManifest(entries);
  const archive = await runTar(["-czf", "-", "-C", dataDir, ...entries], null, true);
  if (!archive.length) throw new Error("SoftHSM and application-state archive is empty");
  return { archive, manifest };
}

async function restoreToken(archive, manifest) {
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  // Recovery must target a clean, isolated persistent directory. Never
  // overwrite existing user/admin state or token material during restore.
  for (const path of ["tokens", "softhsm", "keys", "plan-b.json", "admin-auth.json", "queue", "released", "audit.ndjson"]) {
    try {
      await lstat(resolve(dataDir, path));
      throw new Error("Restore target already contains " + path + "; refusing to overwrite existing state");
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }
  await runTar(["-xzf", "-", "-C", dataDir], archive, false);
  for (const entry of manifest || []) {
    const info = await lstat(resolve(dataDir, entry.path));
    if (info.size !== Number(entry.size) || (entry.type === "file" && !info.isFile()) ||
        (entry.type === "directory" && !info.isDirectory()) ||
        (entry.type === "symlink" && !info.isSymbolicLink())) {
      throw new Error("Restored file manifest verification failed at " + entry.path);
    }
  }
}

try {
  if (mode === "restore") {
    const result = await store.query(
      "SELECT ciphertext,iv,auth_tag,key_fingerprint,archive_sha256,file_manifest,manifest_version FROM softhsm_backup WHERE singleton = TRUE"
    );
    if (!result.rowCount) {
      process.stdout.write("RESTORED=0\n");
    } else {
      const row = result.rows[0];
      if (row.key_fingerprint !== keyFingerprint) throw new Error("SoftHSM backup key fingerprint does not match the configured secret");
      const decipher = createDecipheriv("aes-256-gcm", key, row.iv);
      decipher.setAuthTag(row.auth_tag);
      const archive = Buffer.concat([decipher.update(row.ciphertext), decipher.final()]);
      if (createHash("sha256").update(archive).digest("hex") !== row.archive_sha256) {
        throw new Error("SoftHSM backup archive integrity check failed");
      }
      if (Number(row.manifest_version || 1) >= 2 && !Array.isArray(row.file_manifest)) throw new Error("SoftHSM backup file manifest is missing");
      await restoreToken(archive, row.file_manifest || []);
      for (const path of ["tokens", "softhsm", "keys", "plan-b.json", "admin-auth.json"]) {
        await stat(resolve(dataDir, path));
      }
      process.stdout.write("RESTORED=1\n");
    }
  } else if (mode === "save") {
    for (const path of ["tokens", "softhsm", "keys"]) await stat(resolve(dataDir, path));
    const { archive, manifest } = await archiveToken();
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const ciphertext = Buffer.concat([cipher.update(archive), cipher.final()]);
    const authTag = cipher.getAuthTag();
    await store.pool.query(
      `INSERT INTO softhsm_backup(singleton,ciphertext,iv,auth_tag,key_fingerprint,archive_sha256,file_manifest,manifest_version)
       VALUES (TRUE,$1,$2,$3,$4,$5,$6::jsonb,2)
       ON CONFLICT (singleton) DO UPDATE SET
         ciphertext = EXCLUDED.ciphertext, iv = EXCLUDED.iv, auth_tag = EXCLUDED.auth_tag,
         key_fingerprint = EXCLUDED.key_fingerprint, archive_sha256 = EXCLUDED.archive_sha256,
         file_manifest = EXCLUDED.file_manifest, manifest_version = EXCLUDED.manifest_version,
         updated_at = now()`,
      [ciphertext, iv, authTag, keyFingerprint, createHash("sha256").update(archive).digest("hex"), JSON.stringify(manifest)]
    );
    process.stdout.write("BACKUP_SAVED=1\n");
  } else {
    throw new Error("Usage: softhsm-backup.mjs restore|save [data-directory]");
  }
} finally {
  key.fill(0);
  await store.end();
}
