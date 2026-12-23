import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { spawn } from "node:child_process";
import { validateArchive } from "./backup-archive.mjs";

function sha256File(path) {
  return new Promise((resolvePromise, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(path);
    stream.on("data", chunk => hash.update(chunk));
    stream.once("error", reject);
    stream.once("end", () => resolvePromise(hash.digest("hex")));
  });
}

async function walkRegularFiles(root, current = root, output = []) {
  for (const name of (await readdir(current)).sort()) {
    const path = join(current, name);
    const info = await lstat(path);
    if (info.isSymbolicLink() || (!info.isFile() && !info.isDirectory())) {
      throw new Error("Manifest refuses symlink or special file: " + relative(root, path));
    }
    if (info.isDirectory()) await walkRegularFiles(root, path, output);
    else output.push({
      path: relative(root, path).split(sep).join("/"),
      size: info.size,
      sha256: await sha256File(path)
    });
  }
  return output;
}

export async function createFileManifest(dataDir, entries) {
  const files = [];
  for (const entry of [...entries].sort()) {
    const path = resolve(dataDir, entry);
    const info = await lstat(path);
    if (info.isSymbolicLink()) throw new Error("Manifest refuses symlink: " + entry);
    if (info.isFile()) {
      files.push({ path: entry, size: info.size, sha256: await sha256File(path) });
    } else if (info.isDirectory()) {
      files.push(...await walkRegularFiles(dataDir, path));
    } else {
      throw new Error("Manifest refuses special file: " + entry);
    }
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { version: 1, fileCount: files.length, files };
}

function runTar(args, input) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn("tar", args, { stdio: ["pipe", "ignore", "pipe"] });
    const stderr = [];
    child.stderr.on("data", chunk => stderr.push(chunk));
    child.once("error", reject);
    child.once("close", code => code === 0
      ? resolvePromise()
      : reject(new Error("tar manifest verification failed: " + Buffer.concat(stderr).toString("utf8").slice(0, 1000))));
    child.stdin.end(input);
  });
}

export async function verifyArchiveManifest(archive, manifest) {
  if (!manifest || manifest.version !== 1 || !Array.isArray(manifest.files) ||
      manifest.fileCount !== manifest.files.length || manifest.files.length === 0) {
    throw new Error("SoftHSM backup file manifest is missing or invalid");
  }
  await validateArchive(archive);
  const staging = await mkdtemp(join(tmpdir(), "planb-manifest-check-"));
  try {
    await runTar(["--no-same-owner", "--no-same-permissions", "-xzf", "-", "-C", staging], archive);
    const actual = await walkRegularFiles(staging);
    const expected = [...manifest.files].sort((a, b) => a.path.localeCompare(b.path));
    if (actual.length !== manifest.fileCount) {
      throw new Error("SoftHSM backup file count does not match manifest");
    }
    for (let i = 0; i < expected.length; i++) {
      const a = actual[i], e = expected[i];
      if (!e || a.path !== e.path || a.size !== e.size || a.sha256 !== e.sha256) {
        throw new Error("SoftHSM backup file manifest mismatch: " + (e?.path || a?.path || "unknown"));
      }
    }
    return { fileCount: actual.length, verified: true };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export function canonicalJson(value) {
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort().map(key =>
      JSON.stringify(key) + ":" + canonicalJson(value[key])
    ).join(",") + "}";
  }
  return JSON.stringify(value);
}

export function assertBackupKeyFingerprint(key, expectedFingerprint) {
  const actual = createHash("sha256").update(key).digest("hex");
  if (typeof expectedFingerprint !== "string" || actual !== expectedFingerprint) {
    throw new Error("SoftHSM backup key fingerprint does not match the configured secret");
  }
  return actual;
}
