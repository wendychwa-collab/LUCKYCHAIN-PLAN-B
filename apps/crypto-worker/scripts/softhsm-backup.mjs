import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { createPostgresStore } from "../../api/src/postgres-store.mjs";

const mode = process.argv[2];
const dataDir = resolve(process.argv[3] || process.env.PLANB_PERSISTENT_DIR || "/var/data");
const keyHex = String(process.env.SOFTHSM_BACKUP_KEY || "");
if (!/^[a-fA-F0-9]{64}$/.test(keyHex)) throw new Error("SOFTHSM_BACKUP_KEY must be a 32-byte hex secret");
const key = Buffer.from(keyHex, "hex");
const keyFingerprint = createHash("sha256").update(key).digest("hex");
const defaultState = {
  settings: { brandName: "LUCKYCHAIN", pgpPublicKey: "", drawTime: "21:00", timezone: "Asia/Shanghai" },
  draws: [], payments: [], tickets: [], settlements: []
};
const store = await createPostgresStore({
  legacyStatePath: process.env.PLANB_DATA_FILE || "./data/plan-b.json",
  defaultState,
  initializeState: mode !== "restore"
});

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
  const archive = await runTar(["-czf", "-", "-C", dataDir, ...entries], null, true);
  if (!archive.length) throw new Error("SoftHSM and application-state archive is empty");
  return archive;
}

async function restoreToken(archive) {
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  await runTar(["-xzf", "-", "-C", dataDir], archive, false);
}

try {
  if (mode === "restore") {
    const result = await store.pool.query(
      "SELECT ciphertext,iv,auth_tag,key_fingerprint,archive_sha256 FROM softhsm_backup WHERE singleton = TRUE"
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
      await restoreToken(archive);
      for (const path of ["tokens", "softhsm", "keys", "plan-b.json", "admin-auth.json"]) {
        await stat(resolve(dataDir, path));
      }
      process.stdout.write("RESTORED=1\n");
    }
  } else if (mode === "save") {
    for (const path of ["tokens", "softhsm", "keys"]) await stat(resolve(dataDir, path));
    const archive = await archiveToken();
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const ciphertext = Buffer.concat([cipher.update(archive), cipher.final()]);
    const authTag = cipher.getAuthTag();
    await store.pool.query(
      `INSERT INTO softhsm_backup(singleton,ciphertext,iv,auth_tag,key_fingerprint,archive_sha256)
       VALUES (TRUE,$1,$2,$3,$4,$5)
       ON CONFLICT (singleton) DO UPDATE SET
         ciphertext = EXCLUDED.ciphertext, iv = EXCLUDED.iv, auth_tag = EXCLUDED.auth_tag,
         key_fingerprint = EXCLUDED.key_fingerprint, archive_sha256 = EXCLUDED.archive_sha256,
         updated_at = now()`,
      [ciphertext, iv, authTag, keyFingerprint, createHash("sha256").update(archive).digest("hex")]
    );
    process.stdout.write("BACKUP_SAVED=1\n");
  } else {
    throw new Error("Usage: softhsm-backup.mjs restore|save [data-directory]");
  }
} finally {
  key.fill(0);
  await store.close();
}
