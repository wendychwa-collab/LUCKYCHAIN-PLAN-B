import { spawn } from "node:child_process";
import { lstat, mkdir, mkdtemp, readdir, rename, rm } from "node:fs/promises";
import { dirname, join, posix } from "node:path";

const REQUIRED = ["tokens", "softhsm", "keys", "plan-b.json", "admin-auth.json"];
const OPTIONAL = ["queue", "released", "audit.ndjson"];
const DIRECTORY_ROOTS = new Set(["tokens", "softhsm", "keys", "queue", "released"]);
const FILE_ROOTS = new Set(["plan-b.json", "admin-auth.json", "audit.ndjson"]);
const CONTROL_CHARS = /[\x00-\x1f\x7f]/;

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

export function validateArchiveEntries(entries) {
  if (!Array.isArray(entries) || entries.length === 0) throw new Error("Backup archive is empty");
  const seen = new Set();
  const roots = new Set();

  for (const entry of entries) {
    const rawName = String(entry?.name || "");
    const type = String(entry?.type || "");
    if (!rawName || CONTROL_CHARS.test(rawName) || rawName.includes("\\") || rawName.startsWith("/")) {
      throw new Error("Backup archive contains an unsafe path");
    }
    const name = rawName.endsWith("/") ? rawName.slice(0, -1) : rawName;
    const segments = name.split("/");
    if (!name || segments.some(part => !part || part === "." || part === "..") || posix.normalize(name) !== name) {
      throw new Error("Backup archive contains a non-canonical path");
    }
    if (type !== "-" && type !== "d") throw new Error("Backup archive contains a link or special file");
    if (seen.has(name)) throw new Error("Backup archive contains a duplicate path");
    seen.add(name);

    const root = segments[0];
    if (!DIRECTORY_ROOTS.has(root) && !FILE_ROOTS.has(root)) {
      throw new Error("Backup archive contains an unexpected top-level path");
    }
    roots.add(root);
    if (FILE_ROOTS.has(root) && (segments.length !== 1 || type !== "-")) {
      throw new Error("Backup archive file entry has an invalid type or child path");
    }
    if (DIRECTORY_ROOTS.has(root) && segments.length === 1 && type !== "d") {
      throw new Error("Backup archive directory root has an invalid type");
    }
  }

  for (const root of REQUIRED) {
    if (!roots.has(root)) throw new Error("Backup archive is missing required path: " + root);
    const rootEntry = entries.find(entry => String(entry.name).replace(/\/$/, "") === root);
    const expectedType = DIRECTORY_ROOTS.has(root) ? "d" : "-";
    if (!rootEntry || rootEntry.type !== expectedType) throw new Error("Backup archive required path has an invalid type: " + root);
  }

  return [...roots];
}

export async function validateArchive(archive) {
  if (!Buffer.isBuffer(archive) || archive.length === 0) throw new Error("Backup archive is empty");
  const [namesBuffer, verboseBuffer] = await Promise.all([
    runTar(["-tzf", "-"], archive, true),
    runTar(["-tvzf", "-"], archive, true)
  ]);
  const namesText = namesBuffer.toString("utf8");
  const verboseText = verboseBuffer.toString("utf8");
  const names = namesText.split(/\r?\n/);
  const verbose = verboseText.split(/\r?\n/);
  if (names.at(-1) === "") names.pop();
  if (verbose.at(-1) === "") verbose.pop();
  if (names.length !== verbose.length || names.length === 0) {
    throw new Error("Backup archive listing is malformed");
  }
  return validateArchiveEntries(names.map((name, index) => ({ name, type: verbose[index]?.[0] || "" })));
}

async function assertSafeEntry(root, relativePath) {
  const fullPath = join(root, ...relativePath.split("/"));
  const info = await lstat(fullPath);
  if (info.isSymbolicLink() || (!info.isDirectory() && !info.isFile())) {
    throw new Error("Backup contains a link or special filesystem entry: " + relativePath);
  }
  if (info.isDirectory()) {
    for (const child of await readdir(fullPath)) {
      await assertSafeEntry(root, relativePath + "/" + child);
    }
  }
}

export async function assertSafeTree(root, entries) {
  for (const relativePath of entries) await assertSafeEntry(root, relativePath);
}

export async function restoreArchiveSafely(archive, dataDir) {
  const roots = await validateArchive(archive);
  const targetDir = dataDir;
  const parentDir = dirname(targetDir);
  await mkdir(parentDir, { recursive: true, mode: 0o700 });
  await mkdir(targetDir, { recursive: true, mode: 0o700 });
  const targetInfo = await lstat(targetDir);
  if (!targetInfo.isDirectory() || targetInfo.isSymbolicLink()) {
    throw new Error("Restore target must be a real directory");
  }

  const stagingDir = await mkdtemp(join(parentDir, ".planb-restore-"));
  const moved = [];
  try {
    await runTar(["--no-same-owner", "--no-same-permissions", "-xzf", "-", "-C", stagingDir], archive);
    await assertSafeTree(stagingDir, roots);

    for (const root of roots) {
      try {
        await lstat(join(targetDir, root));
        throw new Error("Restore refused to overwrite existing path: " + root);
      } catch (error) {
        if (error?.code !== "ENOENT") throw error;
      }
    }

    try {
      for (const root of roots) {
        await rename(join(stagingDir, root), join(targetDir, root));
        moved.push(root);
      }
    } catch (error) {
      for (const root of moved.reverse()) {
        await rename(join(targetDir, root), join(stagingDir, root)).catch(() => {});
      }
      throw error;
    }
  } finally {
    await rm(stagingDir, { recursive: true, force: true });
  }
}
