import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHmac, createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";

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
  const offsetByte = digest[digest.length - 1] & 15;
  const binary = ((digest[offsetByte] & 127) << 24) | ((digest[offsetByte + 1] & 255) << 16) | ((digest[offsetByte + 2] & 255) << 8) | (digest[offsetByte + 3] & 255);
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
    const factorSecret = res.data.secret;
    const code = totp(factorSecret);
    req = makeRequest("/api/v1/admin/auth/mfa/verify", "POST", {}, cookie);
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({ factorId, code }));
    assert.equal(res.status, 200);
    assert.equal(res.data.recoveryCodes.length, 10);
    const storedAfterEnroll = await readFile(join(dir, "auth.json"), "utf8");
    assert.equal(storedAfterEnroll.includes(factorSecret), false);

    req = makeRequest("/api/v1/admin/auth/login", "POST");
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({ username: "owner", password: "New-Strong-Owner-Password-2026!" }));
    assert.equal(res.status, 200);
    assert.equal(res.data.mfaRequired, true);
    const loginCookie = res.headers["Set-Cookie"].split(";")[0];
    req = makeRequest("/api/v1/admin/auth/mfa/verify", "POST", {}, loginCookie);
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({ factorId, code: totp(factorSecret, 1) }));
    assert.equal(res.status, 200);
    assert.equal(res.data.recoveryCodes, undefined);
    const authenticatedCookie = loginCookie;

    req = makeRequest("/api/v1/admin/overview");
    req.headers.cookie = authenticatedCookie;
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({}));
    assert.equal(res.status, 200);
    assert.equal(res.data.metrics.activeAdmins, 1);

    req = makeRequest("/api/v1/admin/audit/events?limit=50&offset=0&source=all");
    req.headers.cookie = authenticatedCookie;
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({}));
    assert.equal(res.status, 200);
    assert.ok(res.data.events.some(event => event.event_type === "owner.initialized"));
    assert.ok(res.data.events.some(event => event.event_type === "mfa.login.verified"));

    // Prize-pool modes are mutually exclusive and the wallet mode reads the configured BNB testnet address.
    req = makeRequest("/api/v1/admin/prize-pool", "GET", {}, authenticatedCookie);
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({}));
    assert.equal(res.status, 200);
    assert.equal(res.data.config.mode, "manual");

    req = makeRequest("/api/v1/admin/prize-pool", "PUT", {}, authenticatedCookie);
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({ mode: "wallet", walletAddress: "0x0000000000000000000000000000000000000001" }));
    assert.equal(res.status, 200);
    assert.equal(res.data.config.mode, "wallet");

    const originalFetch = globalThis.fetch;
    const originalRpcUrl = process.env.PLANB_TESTNET_RPC_URL;
    try {
      process.env.PLANB_TESTNET_RPC_URL = "https://rpc.example.test";
      globalThis.fetch = async () => ({ ok: true, json: async () => ({ jsonrpc: "2.0", id: 1, result: "0x16345785d8a0000" }) });
      req = makeRequest("/api/v1/prize-pool/current");
      res = makeResponse();
      await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({}));
      assert.equal(res.status, 200);
      assert.equal(res.data.verifiedOnChain, true);
      assert.equal(res.data.snapshot.currency_code, "tBNB");
    } finally {
      globalThis.fetch = originalFetch;
      if (originalRpcUrl === undefined) delete process.env.PLANB_TESTNET_RPC_URL;
      else process.env.PLANB_TESTNET_RPC_URL = originalRpcUrl;
    }

    req = makeRequest("/api/v1/admin/prize-pool", "POST", {}, authenticatedCookie);
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({ poolDate: "2026-12-23", amount: "1250.50", currencyCode: "USDT", sourceNote: "Test" }));
    assert.equal(res.status, 409);

    req = makeRequest("/api/v1/admin/prize-pool", "PUT", {}, authenticatedCookie);
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({ mode: "manual" }));
    assert.equal(res.status, 200);

    req = makeRequest("/api/v1/admin/prize-pool", "POST", {}, authenticatedCookie);
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({ poolDate: "2026-12-23", amount: "1250.50", currencyCode: "USDT", sourceNote: "Test" }));
    assert.equal(res.status, 201);
    assert.equal(res.data.snapshot.currency_code, "USDT");

    req = makeRequest("/api/v1/admin/users");
    req.headers.cookie = authenticatedCookie;
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({}));
    assert.equal(res.status, 200);
    assert.equal(res.data.administrators.length, 1);
    assert.deepEqual(res.data.administrators[0].roles, ["owner", "system_admin"]);

    req = makeRequest("/api/v1/admin/users", "POST", {}, authenticatedCookie);
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({ username: "editor01", displayName: "Test Editor", roles: ["draw_operator"] }));
    assert.equal(res.status, 201);
    assert.equal(typeof res.data.initialPassword, "string");
    assert.equal(res.data.initialPassword.length >= 24, true);
    // A forged "owner" role must not grant root access: only state.ownerAdminId is canonical.
    const editorId = res.data.administrator.id;
    const statePath = join(dir, "auth.json");
    const persisted = JSON.parse(await readFile(statePath, "utf8"));
    const editor = persisted.admins.find(item => item.id === editorId);
    editor.roles = ["owner"];
    const editorToken = "synthetic-editor-token-with-forged-owner-role";
    persisted.sessions.push({
      id: "synthetic-editor-session",
      adminId: editorId,
      tokenHash: createHash("sha256").update(editorToken).digest("hex"),
      createdAt: Date.now(),
      expiresAt: Date.now() + 60 * 60 * 1000,
      mfaVerifiedAt: Date.now()
    });
    await writeFile(statePath, JSON.stringify(persisted), "utf8");
    const editorCookie = "__Host-planb_admin_session=" + editorToken;

    req = makeRequest("/api/v1/admin/manual-special-signer/access", "GET", {}, editorCookie);
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({}));
    assert.equal(res.status, 200);
    assert.equal(res.data.isOwner, false, "a role label cannot impersonate the canonical Owner");

    req = makeRequest("/api/v1/admin/owner/status", "GET", {}, editorCookie);
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({}));
    assert.equal(res.status, 403);

    req = makeRequest("/api/v1/admin/users", "GET", {}, editorCookie);
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({}));
    assert.equal(res.status, 403);

    // A forged "owner" role must not grant root access: only state.ownerAdminId is canonical.
    const editorId = res.data.administrator.id;
    const statePath = join(dir, "auth.json");
    const persisted = JSON.parse(await readFile(statePath, "utf8"));
    const editor = persisted.admins.find(item => item.id === editorId);
    editor.roles = ["owner"];
    const editorToken = "synthetic-editor-token-with-forged-owner-role";
    persisted.sessions.push({
      id: "synthetic-editor-session",
      adminId: editorId,
      tokenHash: createHash("sha256").update(editorToken).digest("hex"),
      createdAt: Date.now(),
      expiresAt: Date.now() + 60 * 60 * 1000,
      mfaVerifiedAt: Date.now()
    });
    await writeFile(statePath, JSON.stringify(persisted), "utf8");
    const editorCookie = "__Host-planb_admin_session=" + editorToken;

    req = makeRequest("/api/v1/admin/manual-special-signer/access", "GET", {}, editorCookie);
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({}));
    assert.equal(res.status, 200);
    assert.equal(res.data.isOwner, false, "a role label cannot impersonate the canonical Owner");

    req = makeRequest("/api/v1/admin/owner/status", "GET", {}, editorCookie);
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({}));
    assert.equal(res.status, 403);

    req = makeRequest("/api/v1/admin/users", "GET", {}, editorCookie);
    res = makeResponse();
    await handleAdminAuthRoute(req, res, new URL("http://localhost" + req.url), send, async () => ({}));
    assert.equal(res.status, 403);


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
