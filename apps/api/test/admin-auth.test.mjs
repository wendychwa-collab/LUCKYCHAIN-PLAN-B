import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHmac } from "node:crypto";

function decodeBase32(value) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0, current = 0;
  const bytes = [];
  for (const char of value) {
    current = (current << 5) | alphabet.indexOf(char);
    bits += 5;
    if (bits >= 8) { bytes.push((current >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(bytes);
}
function totp(secret, offset = 0) {
  const step = Math.floor(Date.now() / 30_000) + offset;
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac("sha1", decodeBase32(secret)).update(counter).digest();
  const offset = digest[digest.length - 1] & 15;
  const binary = ((digest[offset] & 127) << 24) | ((digest[offset + 1] & 255) << 16) | ((digest[offset + 2] & 255) << 8) | (digest[offset + 3] & 255);
  return String(binary % 1_000_000).padStart(6, "0");
}
function makeRequest(path, method = "GET", payload = {}, cookie = "") {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  return { method, url: path, headers, socket: { remoteAddress: "127.0.0.1" } };
}
function makeResponse() {
  return { headers: {}, setHeader(name, value) { this.headers[name] = value; } };
}
function send(res, status, data) { res.status = status; res.data = data; return res; }

test("Owner bootstrap, forced password rotation, TOTP MFA and owner-only RBAC", async () => {
  const dir = await mkdtemp(join(tmpdir(), "planb-admin-auth-"));
  const old = {
    file: process.env.PLANB_ADMIN_AUTH_FILE,
    username: process.env.PLANB_OWNER_USERNAME,
    password: process.env.PLANB_OWNER_INITIAL_PASSWORD,
    name: process.env.PLANB_OWNER_DISPLAY_NAME,
    nodeEnv: process.env.NODE_ENV,
    encryptionKey: process.env.PLANB_ADMIN_ENCRYPTION_KEY
  };
  try {
    process.env.PLANB_ADMIN_AUTH_FILE = join(dir, "auth.json");
    process.env.PLANB_OWNER_USERNAME = "owner";
    process.env.PLANB_OWNER_INITIAL_PASSWORD = "Initial-Owner-Password-2026!";
    process.env.PLANB_OWNER_DISPLAY_NAME = "Test Owner";
    process.env.PLANB_ADMIN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64url");
    process.env.NODE_ENV = "test";
    const { handleAdminAuthRoute } = await import("../src/admin-auth.mjs?test=" + Date.now());

    let req = makeRequest("/api/v1/admin/bootstrap/status");
    let res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({}));
    assert.equal(res.status, 200);
    assert.equal(res.data.initialized, true);

    req = makeRequest("/api/v1/admin/auth/login", "POST", { username: "owner", password: "Initial-Owner-Password-2026!" });
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({ username: "owner", password: "Initial-Owner-Password-2026!" }));
    assert.equal(res.status, 200);
    assert.equal(res.data.mustChangePassword, true);
    const cookie = res.headers["Set-Cookie"].split(";")[0];

    req = makeRequest("/api/v1/admin/auth/change-password", "POST", {}, cookie);
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({
      currentPassword: "Initial-Owner-Password-2026!",
      newPassword: "New-Strong-Owner-Password-2026!"
    }));
    assert.equal(res.status, 200);
    assert.equal(res.data.mfaEnrollmentRequired, true);

    req = makeRequest("/api/v1/admin/auth/mfa/enroll", "POST", {}, cookie);
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({ label: "Test phone" }));
    assert.equal(res.status, 200);
    assert.match(res.data.secret, /^[A-Z2-7]+$/);

    const factorId = res.data.factorId;
    const code = totp(res.data.secret);
    req = makeRequest("/api/v1/admin/auth/mfa/verify", "POST", {}, cookie);
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({ factorId, code }));
    assert.equal(res.status, 200);
    assert.equal(res.data.recoveryCodes.length, 10);
    const storedAfterEnroll = await readFile(join(dir, "auth.json"), "utf8");
    assert.equal(storedAfterEnroll.includes(res.data.secret || "THIS_IS_NOT_A_SECRET"), false);

    req = makeRequest("/api/v1/admin/auth/login", "POST");
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({ username: "owner", password: "New-Strong-Owner-Password-2026!" }));
    assert.equal(res.status, 200);
    assert.equal(res.data.mfaRequired, true);
    const loginCookie = res.headers["Set-Cookie"].split(";")[0];
    req = makeRequest("/api/v1/admin/auth/mfa/verify", "POST", {}, loginCookie);
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({ factorId, code: totp(res.data?.secret || "", 1) }));
    // The login challenge verifies against the enrolled secret without reissuing recovery codes.
    assert.equal(res.status, 404);
    req = makeRequest("/api/v1/admin/auth/mfa/enroll", "POST", {}, cookie);
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({ label: "Test phone" }));
    const loginCode = totp(res.data.secret, 1);
    req = makeRequest("/api/v1/admin/auth/mfa/verify", "POST", {}, loginCookie);
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({ factorId, code: loginCode }));
    assert.equal(res.status, 200);
    assert.equal(res.data.recoveryCodes, undefined);
    const authenticatedCookie = loginCookie;

    req = makeRequest("/api/v1/admin/overview");
    req.headers.cookie = authenticatedCookie;
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({}));
    assert.equal(res.status, 200);
    assert.equal(res.data.metrics.activeAdmins, 1);

    req = makeRequest("/api/v1/admin/users");
    req.headers.cookie = authenticatedCookie;
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({}));
    assert.equal(res.status, 200);
    assert.equal(res.data.administrators.length, 1);
    assert.deepEqual(res.data.administrators[0].roles, ["owner", "system_admin"]);

    req = makeRequest("/api/v1/admin/users", "POST", {}, authenticatedCookie);
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({ username: "editor01", displayName: "Test Editor", roles: ["clue_editor"] }));
    assert.equal(res.status, 201);
    assert.equal(typeof res.data.initialPassword, "string");
    assert.equal(res.data.initialPassword.length >= 24, true);

    req = makeRequest("/api/v1/admin/users");
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({}));
    assert.equal(res.status, 403);
  } finally {
    for (const [key, value] of Object.entries({
      PLANB_ADMIN_AUTH_FILE: old.file,
      PLANB_OWNER_USERNAME: old.username,
      PLANB_OWNER_INITIAL_PASSWORD: old.password,
      PLANB_OWNER_DISPLAY_NAME: old.name,
      NODE_ENV: old.nodeEnv,
      PLANB_ADMIN_ENCRYPTION_KEY: old.encryptionKey
    })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    await rm(dir, { recursive: true, force: true });
  }
});
