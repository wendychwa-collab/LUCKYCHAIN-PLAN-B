import { randomBytes, randomUUID, createHash, timingSafeEqual, createHmac, scrypt, createCipheriv, createDecipheriv } from "node:crypto";
import { promisify } from "node:util";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const scryptAsync = promisify(scrypt);
const COOKIE = "__Host-planb_admin_session";
const SESSION_MS = 8 * 60 * 60 * 1000;
const MFA_FRESH_MS = 15 * 60 * 1000;
const ALLOWED_ROLES = new Set(["draw_operator", "special_custodian", "security_auditor"]);
const stateFile = resolve(process.env.PLANB_ADMIN_AUTH_FILE || (process.env.PLANB_PERSISTENT_DIR ? `${process.env.PLANB_PERSISTENT_DIR}/admin-auth.json` : "./data/admin-auth.json"));
let authPoolPromise;
let mutationQueue = Promise.resolve();

async function authPool() {
  if (!process.env.DATABASE_URL) return null;
  if (!authPoolPromise) {
    authPoolPromise = import("pg").then(({ Pool }) => new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 2,
      connectionTimeoutMillis: 10000,
      idleTimeoutMillis: 30000,
      keepAlive: true,
      ssl: process.env.PLANB_PG_SSL === "disable" ? false : { rejectUnauthorized: true },
      application_name: "luckychain-plan-b-admin-auth"
    }));
  }
  return authPoolPromise;
}

function normalizeState(parsed) {
  return { ...emptyState(), ...parsed,
    admins: Array.isArray(parsed.admins) ? parsed.admins : [],
    sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
    factors: Array.isArray(parsed.factors) ? parsed.factors : [],
    recoveryCodes: Array.isArray(parsed.recoveryCodes) ? parsed.recoveryCodes : [],
    audit: Array.isArray(parsed.audit) ? parsed.audit : [],
    prizePool: {
      mode: parsed.prizePool?.mode === "wallet" ? "wallet" : "manual",
      walletAddress: typeof parsed.prizePool?.walletAddress === "string" ? parsed.prizePool.walletAddress : "",
      snapshots: Array.isArray(parsed.prizePool?.snapshots) ? parsed.prizePool.snapshots : []
    }
  };
}

async function writeStateFile(state) {
  await mkdir(dirname(stateFile), { recursive: true, mode: 0o700 });
  const temp = stateFile + ".tmp-" + randomUUID();
  await writeFile(temp, JSON.stringify(state), { encoding: "utf8", mode: 0o600, flag: "wx" });
  try { await rename(temp, stateFile); } finally { await unlink(temp).catch(() => {}); }
}
const loginAttempts = new Map();

function emptyState() {
  return {
    admins: [], sessions: [], factors: [], recoveryCodes: [], audit: [], ownerAdminId: null,
    prizePool: { mode: "manual", walletAddress: "", snapshots: [] }
  };
}
async function loadState() {
  const pool = await authPool();
  if (pool) {
    const result = await pool.query("SELECT state,source_sha256 FROM planb_admin_auth_state WHERE singleton = TRUE");
    if (result.rowCount) {
      const state = normalizeState(result.rows[0].state || {});
      // Keep a protected local mirror for the encrypted disaster-recovery archive,
      // but only rewrite it when missing or stale.
      let mirrorMatches = false;
      try { mirrorMatches = sha(await readFile(stateFile, "utf8")) === String(result.rows[0].source_sha256 || ""); }
      catch (error) { if (error?.code !== "ENOENT") throw error; }
      if (!mirrorMatches) {
        await writeStateFile(state).catch(error => console.error("PLAN B admin-auth mirror write failed:", error?.code || "unknown"));
      }
      return state;
    }
  }
  let state;
  try {
    state = normalizeState(JSON.parse(await readFile(stateFile, "utf8")));
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
    state = emptyState();
  }
  if (pool) {
    const raw = JSON.stringify(state);
    await pool.query(
      "INSERT INTO planb_admin_auth_state(singleton,state,source_sha256,revision) VALUES (TRUE,$1::jsonb,$2,1) ON CONFLICT (singleton) DO NOTHING",
      [raw, sha(raw)]
    );
  }
  return state;
}

async function saveState(state) {
  const raw = JSON.stringify(state);
  const pool = await authPool();
  if (pool) {
    await pool.query(
      `INSERT INTO planb_admin_auth_state(singleton,state,source_sha256,revision)
       VALUES (TRUE,$1::jsonb,$2,1)
       ON CONFLICT (singleton) DO UPDATE SET
         state = EXCLUDED.state,
         source_sha256 = EXCLUDED.source_sha256,
         revision = planb_admin_auth_state.revision + 1,
         updated_at = now()`,
      [raw, sha(raw)]
    );
  }
  await writeStateFile(state).catch(error => {
    if (!pool) throw error;
    console.error("PLAN B admin-auth mirror write failed:", error?.code || "unknown");
  });
}

function locked(task) {
  const result = mutationQueue.then(task, task);
  mutationQueue = result.catch(() => {});
  return result;
}
function sha(value) { return createHash("sha256").update(String(value)).digest("hex"); }
function encryptionKey() {
  const encoded = String(process.env.PLANB_ADMIN_ENCRYPTION_KEY || "");
  const key = Buffer.from(encoded, "base64url");
  if (key.length !== 32) throw new Error("PLANB_ADMIN_ENCRYPTION_KEY must be a base64url-encoded 32-byte key");
  return key;
}
function encryptSecret(secret) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map(value => value.toString("base64url")).join(".");
}
function decryptSecret(encoded) {
  const [ivText, tagText, dataText] = String(encoded || "").split(".");
  if (!ivText || !tagText || !dataText) throw new Error("Encrypted MFA secret is invalid");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(ivText, "base64url"));
  decipher.setAuthTag(Buffer.from(tagText, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(dataText, "base64url")), decipher.final()]).toString("utf8");
}
function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && timingSafeEqual(left, right);
}
async function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  const derived = await scryptAsync(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });
  return `scrypt$32768$8$1$${salt}$${Buffer.from(derived).toString("hex")}`;
}
async function verifyPassword(password, encoded) {
  const [kind, n, r, p, salt, expected] = String(encoded || "").split("$");
  if (kind !== "scrypt" || !salt || !expected) return false;
  try {
    const derived = await scryptAsync(password, salt, 64, { N: Number(n), r: Number(r), p: Number(p), maxmem: 128 * 1024 * 1024 });
    return safeEqual(Buffer.from(derived).toString("hex"), expected);
  } catch { return false; }
}
function base32Encode(buffer) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0, value = 0, out = "";
  for (const byte of buffer) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += alphabet[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];
  return out;
}
function base32Decode(input) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0, value = 0;
  const out = [];
  for (const char of String(input).toUpperCase().replace(/=|\s/g, "")) {
    const index = alphabet.indexOf(char);
    if (index < 0) throw new Error("Invalid base32 secret");
    value = (value << 5) | index; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
function totpAt(secret, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const offset = digest[digest.length - 1] & 15;
  const binary = ((digest[offset] & 127) << 24) | ((digest[offset + 1] & 255) << 16) | ((digest[offset + 2] & 255) << 8) | (digest[offset + 3] & 255);
  return String(binary % 1_000_000).padStart(6, "0");
}
function verifyTotp(secret, code, lastStep = -1) {
  const normalized = String(code || "").replace(/\D/g, "");
  if (!/^\d{6}$/.test(normalized)) return null;
  const current = Math.floor(Date.now() / 30_000);
  for (const step of [current - 1, current, current + 1]) {
    if (step > lastStep && safeEqual(totpAt(secret, step), normalized)) return step;
  }
  return null;
}
function cookieValue(req) {
  const header = String(req.headers.cookie || "");
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === COOKIE) return decodeURIComponent(rest.join("="));
  }
  return "";
}
function setSessionCookie(res, token) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800${secure}`);
}
function clearSessionCookie(res) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`);
}
function audit(state, admin, action, detail = {}) {
  state.audit.unshift({ id: randomUUID(), at: new Date().toISOString(), actorId: admin?.id || null, actor: admin?.username || "system", action, detail });
  state.audit = state.audit.slice(0, 2000);
}
function response(res, send, status, data) {
  send(res, status, data);
  // The server uses this boolean to stop routing after a handled response.
  // Returning send() is unsafe because ServerResponse.end() returns undefined.
  return true;
}
function message(res, send, status, text) {
  return response(res, send, status, { message: text });
}
function validPassword(value) {
  return typeof value === "string" && value.length >= 12 && value.length <= 256 &&
    /[a-z]/.test(value) && /[A-Z]/.test(value) && /\d/.test(value) && /[^A-Za-z0-9]/.test(value);
}
function newTemporaryPassword() { return randomBytes(24).toString("base64url") + "aA1!"; }
function findSession(state, req, allowPending = false) {
  const token = cookieValue(req);
  if (!token) return null;
  const tokenHash = sha(token);
  const session = state.sessions.find(item => safeEqual(item.tokenHash, tokenHash) && item.expiresAt > Date.now());
  if (!session) return null;
  const admin = state.admins.find(item => item.id === session.adminId && item.active);
  if (!admin || (!allowPending && !session.mfaVerifiedAt)) return null;
  return { session, admin };
}
async function createSession(state, admin, res) {
  const token = randomBytes(32).toString("base64url");
  const session = { id: randomUUID(), adminId: admin.id, tokenHash: sha(token), createdAt: Date.now(), expiresAt: Date.now() + SESSION_MS, mfaVerifiedAt: null };
  state.sessions = state.sessions.filter(item => item.expiresAt > Date.now());
  state.sessions.push(session);
  setSessionCookie(res, token);
  return session;
}
async function ensureOwner(state) {
  if (state.ownerAdminId && state.admins.some(item => item.id === state.ownerAdminId && item.active)) return false;
  if (state.admins.length) return false;
  const username = String(process.env.PLANB_OWNER_USERNAME || "").trim().toLowerCase();
  const initialPassword = String(process.env.PLANB_OWNER_INITIAL_PASSWORD || "");
  if (!/^[a-z0-9][a-z0-9._-]{2,47}$/.test(username) || !validPassword(initialPassword)) return false;
  const admin = {
    id: randomUUID(), username, display_name: String(process.env.PLANB_OWNER_DISPLAY_NAME || "平台唯一 Owner"),
    password_hash: await hashPassword(initialPassword), active: true, must_change_password: true,
    roles: ["owner", "system_admin"], created_at: new Date().toISOString()
  };
  state.admins.push(admin);
  state.ownerAdminId = admin.id;
  audit(state, admin, "owner.initialized", { roles: admin.roles });
  await saveState(state);
  return true;
}
function originAllowed(req) {
  const origin = String(req.headers.origin || "");
  if (!origin) return true;
  try {
    const url = new URL(origin);
    if (url.protocol !== "https:" && url.hostname !== "localhost") return false;
    const explicit = (process.env.PLANB_ADMIN_ALLOWED_ORIGINS || "").split(",").map(x => x.trim()).filter(Boolean);
    if (explicit.length) return explicit.includes(origin);
    return url.hostname === "localhost";
  } catch { return false; }
}
function factorList(state, adminId) {
  return state.factors.filter(item => item.adminId === adminId).map(({ id, kind, label, verifiedAt, createdAt }) => ({
    id, factor_kind: kind, label, verified_at: verifiedAt ? new Date(verifiedAt).toISOString() : null, created_at: new Date(createdAt).toISOString()
  }));
}
function ownerOnly(admin) { return admin.roles.includes("owner") && admin.id; }
function freshMfa(session) { return Boolean(session?.mfaVerifiedAt && Date.now() - session.mfaVerifiedAt <= MFA_FRESH_MS); }

export async function authorizeAdminSession(req, { owner = false, requireFreshMfa = true } = {}) {
  const state = await loadState();
  const found = findSession(state, req);
  if (!found) return { ok: false, status: 401, message: "請先完成管理員登入及 MFA 驗證。" };
  if (owner && !ownerOnly(found.admin)) return { ok: false, status: 403, message: "此操作僅限唯一 Owner。" };
  if (requireFreshMfa && !freshMfa(found.session)) return { ok: false, status: 403, message: "請重新完成 MFA 驗證後再操作。" };
  return { ok: true, admin: { id: found.admin.id, username: found.admin.username }, sessionId: found.session.id };
}

export async function recordAdminAudit(req, action, detail = {}) {
  return locked(async () => {
    const state = await loadState();
    const found = findSession(state, req);
    if (!found) return false;
    audit(state, found.admin, action, detail);
    await saveState(state);
    return true;
  });
}

export async function handleAdminAuthRoute(req, res, url, send, body) {
  const path = url.pathname;
  const method = req.method || "GET";

  // Public prize-pool feed: only exposes the currently selected source, never admin credentials.
  if (path === "/api/v1/prize-pool/current" && method === "GET") {
    const state = await loadState();
    const pool = state.prizePool || { mode: "manual", walletAddress: "", snapshots: [] };
    if (pool.mode === "wallet") {
      const walletAddress = String(pool.walletAddress || "");
      if (!/^0x[a-fA-F0-9]{40}$/.test(walletAddress)) return response(res, send, 200, { mode: "wallet", poolDate: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(new Date()), snapshot: null, verifiedOnChain: false, message: "獎池錢包地址尚未設定。" });
      const rpcUrl = String(process.env.PLANB_TESTNET_RPC_URL || "");
      if (!rpcUrl) return message(res, send, 503, "BNB 測試網 RPC 尚未配置。");
      try {
        const rpcResponse = await fetch(rpcUrl, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getBalance", params: [walletAddress, "latest"] }),
          signal: AbortSignal.timeout(8000)
        });
        if (!rpcResponse.ok) throw new Error("RPC HTTP error");
        const rpcData = await rpcResponse.json();
        if (rpcData.error || !/^0x[0-9a-f]+$/i.test(String(rpcData.result || ""))) throw new Error("RPC balance response invalid");
        const wei = BigInt(rpcData.result);
        const whole = wei / 1000000000000000000n;
        const fraction = (wei % 1000000000000000000n).toString().padStart(18, "0").slice(0, 8).replace(/0+$/, "");
        const amount = whole.toString() + (fraction ? "." + fraction : "");
        const now = new Date();
        const poolDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(now);
        return response(res, send, 200, {
          mode: "wallet", poolDate, walletAddress, verifiedOnChain: true,
          snapshot: { id: "live-" + now.getTime(), pool_date: poolDate, amount, currency_code: "tBNB", source_note: "BNB 測試網鏈上即時餘額 · " + walletAddress, created_at: now.toISOString() }
        });
      } catch {
        return message(res, send, 503, "目前無法讀取 BNB 測試網錢包餘額，請稍後重試。");
      }
    }
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(new Date());
    const latest = (pool.snapshots || []).find(item => item.pool_date === today) || null;
    return response(res, send, 200, { mode: "manual", poolDate: today, snapshot: latest, verifiedOnChain: false });
  }

  if (!path.startsWith("/api/v1/admin/")) return false;
  if (!originAllowed(req)) { message(res, send, 403, "跨來源管理請求已拒絕。"); return true; }

  if (method === "GET" && path === "/api/v1/admin/bootstrap/status") {
    const state = await locked(async () => { const current = await loadState(); await ensureOwner(current); return current; });
    return response(res, send, 200, { initialized: Boolean(state.ownerAdminId), ownerReady: Boolean(state.ownerAdminId) });
  }

  if (method === "POST" && path === "/api/v1/admin/auth/login") {
    const input = await body(req);
    const username = String(input.username || "").trim().toLowerCase();
    const key = `${req.socket.remoteAddress || "unknown"}:${username}`;
    const now = Date.now();
    let attempt = loginAttempts.get(key);
    if (attempt?.lockedUntil > now) { message(res, send, 429, "登入嘗試過多，帳號暫時鎖定 15 分鐘。"); return true; }
    if (!attempt || now - attempt.windowStartedAt > 15 * 60 * 1000) attempt = { count: 0, windowStartedAt: now, lockedUntil: 0 };
    return await locked(async () => {
      const state = await loadState();
      await ensureOwner(state);
      const admin = state.admins.find(item => item.username === username);
      const valid = admin && admin.active && await verifyPassword(String(input.password || ""), admin.password_hash);
      if (!valid) {
        attempt.count += 1;
        if (attempt.count >= 5) attempt.lockedUntil = Date.now() + 15 * 60 * 1000;
        loginAttempts.set(key, attempt);
        audit(state, null, "auth.login.failed", { username: username.slice(0, 48) });
        await saveState(state);
        message(res, send, 401, "帳號或密碼不正確，或帳號已停用。"); return true;
      }
      loginAttempts.delete(key);
      await createSession(state, admin, res);
      audit(state, admin, "auth.login.success");
      await saveState(state);
      if (admin.must_change_password) return response(res, send, 200, { mustChangePassword: true });
      const verified = state.factors.find(item => item.adminId === admin.id && item.verifiedAt);
      if (verified) return response(res, send, 200, { mfaRequired: true, mfaFactorId: verified.id });
      return response(res, send, 200, { mfaEnrollmentRequired: true });
    });
  }

  if (method === "POST" && path === "/api/v1/admin/auth/logout") {
    return await locked(async () => {
      const state = await loadState();
      const token = cookieValue(req);
      const tokenHash = token ? sha(token) : "";
      const priorSession = state.sessions.find(item => token && safeEqual(item.tokenHash, tokenHash));
      const found = priorSession ? state.admins.find(item => item.id === priorSession.adminId) : null;
      if (token) state.sessions = state.sessions.filter(item => !safeEqual(item.tokenHash, tokenHash));
      audit(state, found || null, "auth.logout");
      await saveState(state);
      clearSessionCookie(res);
      response(res, send, 200, { message: "已安全登出。" }); return true;
    });
  }

  if (method === "POST" && path === "/api/v1/admin/auth/change-password") {
    const input = await body(req);
    return await locked(async () => {
      const state = await loadState();
      const found = findSession(state, req, true);
      if (!found) { message(res, send, 401, "登入狀態已失效，請重新登入。"); return true; }
      if (!await verifyPassword(String(input.currentPassword || ""), found.admin.password_hash)) { message(res, send, 401, "目前密碼不正確。"); return true; }
      if (!validPassword(input.newPassword)) { message(res, send, 400, "新密碼至少 12 個字元，並須包含大小寫英文字母、數字及符號。"); return true; }
      if (await verifyPassword(input.newPassword, found.admin.password_hash)) { message(res, send, 400, "新密碼不可與目前密碼相同。"); return true; }
      found.admin.password_hash = await hashPassword(input.newPassword);
      found.admin.must_change_password = false;
      state.sessions = state.sessions.filter(item => item.adminId !== found.admin.id || item.id === found.session.id);
      found.session.mfaVerifiedAt = null;
      const hasFactor = state.factors.some(item => item.adminId === found.admin.id && item.verifiedAt);
      audit(state, found.admin, "auth.password.changed");
      await saveState(state);
      return response(res, send, 200, hasFactor ? { mfaRequired: true, mfaFactorId: state.factors.find(item => item.adminId === found.admin.id && item.verifiedAt).id } : { mfaEnrollmentRequired: true });
    });
  }

  if (path === "/api/v1/admin/prize-pool" && (method === "GET" || method === "PUT" || method === "POST")) {
    const input = method === "GET" ? {} : await body(req);
    return await locked(async () => {
      const state = await loadState();
      const found = findSession(state, req);
      if (!found || !ownerOnly(found.admin)) { message(res, send, found ? 403 : 401, "只有已完成 MFA 登入的 Owner 可以管理獎池資訊。"); return true; }
      state.prizePool ||= { mode: "manual", walletAddress: "", snapshots: [] };
      if (method === "GET") {
        return response(res, send, 200, {
          config: { mode: state.prizePool.mode, walletAddress: state.prizePool.walletAddress, chainId: 97 },
          snapshots: state.prizePool.snapshots
        });
      }
      if (method === "PUT") {
        const mode = input.mode === "wallet" ? "wallet" : input.mode === "manual" ? "manual" : "";
        const walletAddress = String(input.walletAddress || "").trim();
        if (!mode) { message(res, send, 400, "請選擇人工公布或錢包即時讀取模式。"); return true; }
        if (mode === "wallet" && !/^0x[a-fA-F0-9]{40}$/.test(walletAddress)) { message(res, send, 400, "請輸入有效的 BNB 錢包地址（0x 開頭，共 42 個字元）。"); return true; }
        state.prizePool.mode = mode;
        state.prizePool.walletAddress = mode === "wallet" ? walletAddress : "";
        audit(state, found.admin, "prize_pool.mode.updated", { mode, walletAddress: mode === "wallet" ? walletAddress : undefined });
        await saveState(state);
        return response(res, send, 200, { message: "獎池模式已更新。", config: { mode, walletAddress: state.prizePool.walletAddress, chainId: 97 } });
      }
      if (state.prizePool.mode !== "manual") { message(res, send, 409, "目前使用錢包即時讀取模式，不能同時人工公布；請先切換回人工公布模式。"); return true; }
      const poolDate = String(input.poolDate || "");
      const amount = String(input.amount || "").trim();
      const currencyCode = String(input.currencyCode || "USDT").toUpperCase();
      const sourceNote = String(input.sourceNote || "").trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(poolDate) || !Number.isFinite(Date.parse(poolDate + "T00:00:00Z")) ||
          !/^(?:0|[1-9]\d{0,14})(?:\.\d{1,8})?$/.test(amount) || Number(amount) <= 0 ||
          !["USDT", "USDC", "BNB"].includes(currencyCode) || !sourceNote || sourceNote.length > 500) {
        message(res, send, 400, "日期、金額、幣別或來源備註格式無效。"); return true;
      }
      const snapshot = { id: randomUUID(), pool_date: poolDate, amount, currency_code: currencyCode, source_type: "manual", source_note: sourceNote, created_at: new Date().toISOString() };
      state.prizePool.snapshots.unshift(snapshot);
      state.prizePool.snapshots = state.prizePool.snapshots.slice(0, 5000);
      audit(state, found.admin, "prize_pool.snapshot.published", { poolDate, currencyCode });
      await saveState(state);
      return response(res, send, 201, { snapshot });
    });
  }

  if (method === "GET" && path === "/api/v1/admin/auth/mfa/status") {
    const state = await loadState();
    const found = findSession(state, req, true);
    if (!found) { message(res, send, 401, "請先登入管理員帳號。"); return true; }
    return response(res, send, 200, { factors: factorList(state, found.admin.id) });
  }

  if (method === "POST" && path === "/api/v1/admin/auth/mfa/enroll") {
    const input = await body(req);
    return await locked(async () => {
      const state = await loadState();
      const found = findSession(state, req, true);
      if (!found || found.admin.must_change_password) { message(res, send, 401, "請先登入並完成首次密碼更新。"); return true; }
      const active = state.factors.find(item => item.adminId === found.admin.id && item.verifiedAt);
      if (active) { message(res, send, 409, "此管理員已啟用 MFA。"); return true; }
      let factor = state.factors.find(item => item.adminId === found.admin.id && !item.verifiedAt);
      if (!factor) {
        const secret = base32Encode(randomBytes(20));
        factor = { id: randomUUID(), adminId: found.admin.id, kind: "totp", label: String(input.label || "管理員驗證器").slice(0, 80), secretCiphertext: encryptSecret(secret), createdAt: Date.now(), verifiedAt: null, lastUsedStep: -1 };
        state.factors.push(factor);
      }
      const issuer = "TaiwanLottoAdmin";
      const account = encodeURIComponent(found.admin.username);
      const secret = decryptSecret(factor.secretCiphertext);
      const otpauthUri = `otpauth://totp/${issuer}:${account}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
      audit(state, found.admin, "mfa.enrollment.started");
      await saveState(state);
      return response(res, send, 200, { factorId: factor.id, secret, otpauthUri, instructions: "在 Google Authenticator 或 Microsoft Authenticator 中新增帳戶，選擇手動輸入設定金鑰，輸入此密鑰後再填入 App 顯示的六位數代碼。" });
    });
  }

  if (method === "POST" && path === "/api/v1/admin/auth/mfa/verify") {
    const input = await body(req);
    return await locked(async () => {
      const state = await loadState();
      const found = findSession(state, req, true);
      if (!found) { message(res, send, 401, "登入狀態已失效。"); return true; }
      const factor = state.factors.find(item => item.id === String(input.factorId || "") && item.adminId === found.admin.id);
      if (!factor) { message(res, send, 404, "找不到待驗證的 MFA 裝置。"); return true; }
      const step = verifyTotp(decryptSecret(factor.secretCiphertext), input.code, factor.lastUsedStep ?? -1);
      if (step === null) { audit(state, found.admin, "mfa.verification.failed"); await saveState(state); message(res, send, 401, "驗證碼不正確或已使用，請輸入最新代碼。"); return true; }
      factor.lastUsedStep = step;
      found.session.mfaVerifiedAt = Date.now();
      if (factor.verifiedAt) {
        audit(state, found.admin, "mfa.login.verified", { factorId: factor.id });
        await saveState(state);
        return response(res, send, 200, { message: "MFA 驗證成功。" });
      }
      factor.verifiedAt = Date.now();
      const recoveryCodes = Array.from({ length: 10 }, () => randomBytes(5).toString("hex").toUpperCase());
      state.recoveryCodes = state.recoveryCodes.filter(item => item.adminId !== found.admin.id);
      for (const code of recoveryCodes) state.recoveryCodes.push({ id: randomUUID(), adminId: found.admin.id, codeHash: sha(code), usedAt: null });
      audit(state, found.admin, "mfa.enabled", { factorId: factor.id });
      await saveState(state);
      return response(res, send, 200, { recoveryCodes });
    });
  }

  if (method === "POST" && path === "/api/v1/admin/auth/mfa/verify-recovery") {
    const input = await body(req);
    return await locked(async () => {
      const state = await loadState();
      const found = findSession(state, req, true);
      if (!found) { message(res, send, 401, "登入狀態已失效。"); return true; }
      const code = String(input.code || "").replace(/[^a-fA-F0-9]/g, "").toUpperCase();
      const recovery = state.recoveryCodes.find(item => item.adminId === found.admin.id && !item.usedAt && safeEqual(item.codeHash, sha(code)));
      if (!recovery) { audit(state, found.admin, "mfa.recovery.failed"); await saveState(state); message(res, send, 401, "恢復碼無效或已使用。"); return true; }
      recovery.usedAt = Date.now();
      found.session.mfaVerifiedAt = Date.now();
      audit(state, found.admin, "mfa.recovery.used");
      await saveState(state);
      response(res, send, 200, { message: "恢復碼驗證成功。" }); return true;
    });
  }

  if (method === "GET" && path === "/api/v1/admin/audit/events") {
    const state = await loadState();
    const found = findSession(state, req);
    if (!found) { message(res, send, 401, "請先完成管理員登入及 MFA 驗證。"); return true; }
    if (!ownerOnly(found.admin) && !found.admin.roles.includes("security_auditor")) {
      message(res, send, 403, "此帳號沒有操作與安全紀錄查閱權限。"); return true;
    }
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") || 50)));
    const offset = Math.max(0, Number(url.searchParams.get("offset") || 0));
    const source = ["all", "admin", "security"].includes(url.searchParams.get("source")) ? url.searchParams.get("source") : "all";
    const securityPattern = /^(login|logout|password|mfa|session|owner|auth|recovery|security)\./i;
    const normalized = state.audit.map(item => {
      const eventType = String(item.action || "unknown");
      const eventSource = securityPattern.test(eventType) || /^admin\.(password|sessions)\./i.test(eventType) ? "security" : "admin";
      const detail = item.detail && typeof item.detail === "object" ? item.detail : {};
      const entityId = detail.targetAdminId || detail.adminId || detail.round || detail.requestId || "";
      const entityType = detail.targetAdminId || detail.adminId ? "admin" : detail.round ? "draw" : detail.requestId ? "api_request" : "system";
      return {
        id: item.id, created_at: item.at, actor_admin_id: item.actorId || null,
        actor_name: item.actor || "system", event_type: eventType,
        entity_type: entityType, entity_id: String(entityId),
        metadata: detail, source: eventSource
      };
    });
    // Include API write-request records as well as login/MFA/admin-domain events.
    const apiAuditFile = resolve(process.env.AUDIT_LOG_FILE || "./data/audit.ndjson");
    try {
      const lines = (await readFile(apiAuditFile, "utf8")).split(/\r?\n/).filter(Boolean);
      for (const line of lines) {
        try {
          const item = JSON.parse(line);
          const pathName = String(item.path || "");
          const eventSource = /\/(auth|mfa|recovery)(\/|$)/i.test(pathName) ? "security" : "admin";
          normalized.push({
            id: String(item.requestId || randomUUID()), created_at: item.timestamp,
            actor_admin_id: null, actor_name: item.actor === "bearer-token" ? "API Token" : "Session / API",
            event_type: "api." + String(item.method || "unknown").toLowerCase() + "." + String(item.status || "unknown"),
            entity_type: "api_endpoint", entity_id: pathName,
            metadata: { requestId: item.requestId, method: item.method, status: item.status },
            source: eventSource
          });
        } catch {}
      }
    } catch (error) { if (error?.code !== "ENOENT") throw error; }
    const filtered = normalized.filter(item => source === "all" || item.source === source)
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    return response(res, send, 200, { events: filtered.slice(offset, offset + limit), total: filtered.length, limit, offset });
  }

  if (method === "GET" && path === "/api/v1/admin/manual-special-signer/access") {
    const state = await loadState();
    const found = findSession(state, req);
    if (!found) { message(res, send, 401, "請先完成管理員登入及 MFA 驗證。"); return true; }
    return response(res, send, 200, { isOwner: ownerOnly(found.admin) });
  }

  if (method === "GET" && path === "/api/v1/admin/overview") {
    const state = await loadState();
    const found = findSession(state, req);
    if (!found) { message(res, send, 401, "請先完成管理員登入及 MFA 驗證。"); return true; }
    if (!found.admin.roles.includes("owner") && !found.admin.roles.includes("system_admin")) { message(res, send, 403, "此帳號沒有系統總覽權限。"); return true; }
    return response(res, send, 200, {
      generatedAt: new Date().toISOString(), database: "staging-json-auth-store",
      metrics: { activeAdmins: state.admins.filter(x => x.active).length, activeSessions: state.sessions.filter(x => x.expiresAt > Date.now()).length, auditEvents: state.audit.length, fallbackRuns: null },
      availability: { adminAuth: true, mfa: true, roleManagement: true },
      note: "管理員身份、MFA、角色、審計與 SoftHSM 開獎管理 API 已連接測試服務。"
    });
  }

  if (path === "/api/v1/admin/owner/status" && method === "GET") {
    const state = await loadState();
    const found = findSession(state, req);
    if (!found || !ownerOnly(found.admin) || !freshMfa(found.session)) { message(res, send, 403, "只有唯一 Owner 且最近 15 分鐘內完成 MFA 的 Session 可以查看 Owner 狀態。"); return true; }
    return response(res, send, 200, { ownerAdminId: state.ownerAdminId });
  }

  if (path === "/api/v1/admin/owner/recovery/request" && method === "POST") {
    message(res, send, 503, "Owner 郵件恢復服務尚未配置；請使用既有 Owner 密碼及 MFA，或由部署管理員執行受控恢復。"); return true;
  }
  if (/^\/api\/v1\/admin\/owner\/elevations\/[^/]+\/request$/.test(path) && method === "POST") {
    message(res, send, 503, "Owner 郵件升權核准服務尚未配置；目前不接受自助升權。"); return true;
  }

  if (path === "/api/v1/admin/users" && method === "GET") {
    const state = await loadState();
    const found = findSession(state, req);
    if (!found || !ownerOnly(found.admin) || !freshMfa(found.session)) { message(res, send, 403, "只有唯一 Owner 且最近 15 分鐘內完成 MFA 的 Session 可以管理管理員帳號。"); return true; }
    const administrators = state.admins.map(admin => ({
      id: admin.id, username: admin.username, display_name: admin.display_name, active: admin.active,
      must_change_password: admin.must_change_password, created_at: admin.created_at, roles: admin.roles,
      active_sessions: state.sessions.filter(s => s.adminId === admin.id && s.expiresAt > Date.now()).length,
      verified_mfa_factors: state.factors.filter(f => f.adminId === admin.id && f.verifiedAt).length
    }));
    return response(res, send, 200, { administrators });
  }

  if (path === "/api/v1/admin/users" && method === "POST") {
    const input = await body(req);
    return await locked(async () => {
      const state = await loadState();
      const found = findSession(state, req);
      if (!found || !ownerOnly(found.admin) || !freshMfa(found.session)) { message(res, send, 403, "只有唯一 Owner 且最近 15 分鐘內完成 MFA 的 Session 可以建立管理員帳號。"); return true; }
      const username = String(input.username || "").trim().toLowerCase();
      const displayName = String(input.displayName || "").trim().slice(0, 120);
      const roles = Array.isArray(input.roles) ? [...new Set(input.roles.map(String))] : [];
      if (!/^[a-z0-9][a-z0-9._-]{2,47}$/.test(username) || !displayName || !roles.length || roles.some(role => !ALLOWED_ROLES.has(role))) {
        message(res, send, 400, "帳號、顯示名稱或角色設定無效。"); return true;
      }
      if (state.admins.some(item => item.username === username)) { message(res, send, 409, "此登入帳號已存在。"); return true; }
      const initialPassword = newTemporaryPassword();
      const admin = { id: randomUUID(), username, display_name: displayName, password_hash: await hashPassword(initialPassword), active: true, must_change_password: true, roles, created_at: new Date().toISOString() };
      state.admins.push(admin);
      audit(state, found.admin, "admin.created", { targetAdminId: admin.id, roles });
      await saveState(state);
      return response(res, send, 201, { administrator: { id: admin.id, username, display_name: displayName, roles }, initialPassword });
    });
  }

  const roleMatch = path.match(/^\/api\/v1\/admin\/users\/([^/]+)\/roles$/);
  if (roleMatch && method === "PATCH") {
    const input = await body(req);
    return await locked(async () => {
      const state = await loadState();
      const found = findSession(state, req);
      if (!found || !ownerOnly(found.admin) || !freshMfa(found.session)) { message(res, send, 403, "只有唯一 Owner 且最近 15 分鐘內完成 MFA 的 Session 可以調整角色。"); return true; }
      const target = state.admins.find(item => item.id === decodeURIComponent(roleMatch[1]));
      const roles = Array.isArray(input.roles) ? [...new Set(input.roles.map(String))] : [];
      if (!target || target.id === state.ownerAdminId || !roles.every(role => ALLOWED_ROLES.has(role))) { message(res, send, 400, "目標帳號或角色設定無效。"); return true; }
      target.roles = roles;
      audit(state, found.admin, "admin.roles.updated", { targetAdminId: target.id, roles });
      await saveState(state);
      response(res, send, 200, { message: "角色已更新。" }); return true;
    });
  }

  const activeMatch = path.match(/^\/api\/v1\/admin\/users\/([^/]+)\/active$/);
  if (activeMatch && method === "PATCH") {
    const input = await body(req);
    return await locked(async () => {
      const state = await loadState();
      const found = findSession(state, req);
      if (!found || !ownerOnly(found.admin) || !freshMfa(found.session)) { message(res, send, 403, "只有唯一 Owner 且最近 15 分鐘內完成 MFA 的 Session 可以停用管理員。"); return true; }
      const target = state.admins.find(item => item.id === decodeURIComponent(activeMatch[1]));
      if (!target || target.id === state.ownerAdminId || typeof input.active !== "boolean") { message(res, send, 400, "不能停用唯一 Owner，或請求資料無效。"); return true; }
      target.active = input.active;
      if (!target.active) state.sessions = state.sessions.filter(s => s.adminId !== target.id);
      audit(state, found.admin, target.active ? "admin.activated" : "admin.deactivated", { targetAdminId: target.id });
      await saveState(state);
      response(res, send, 200, { message: "帳號狀態已更新。" }); return true;
    });
  }

  const revokeMatch = path.match(/^\/api\/v1\/admin\/users\/([^/]+)\/sessions\/revoke$/);
  if (revokeMatch && method === "POST") {
    return await locked(async () => {
      const state = await loadState();
      const found = findSession(state, req);
      if (!found || !ownerOnly(found.admin) || !freshMfa(found.session)) { message(res, send, 403, "只有唯一 Owner 且最近 15 分鐘內完成 MFA 的 Session 可以撤銷 Session。"); return true; }
      const targetId = decodeURIComponent(revokeMatch[1]);
      if (targetId === state.ownerAdminId) { message(res, send, 400, "為避免 Owner 鎖死自己，請使用安全登出或密碼重設流程。"); return true; }
      const before = state.sessions.length;
      state.sessions = state.sessions.filter(s => s.adminId !== targetId);
      audit(state, found.admin, "admin.sessions.revoked", { targetAdminId: targetId, count: before - state.sessions.length });
      await saveState(state);
      response(res, send, 200, { revokedCount: before - state.sessions.length }); return true;
    });
  }

  const resetMatch = path.match(/^\/api\/v1\/admin\/users\/([^/]+)\/reset-password$/);
  if (resetMatch && method === "POST") {
    return await locked(async () => {
      const state = await loadState();
      const found = findSession(state, req);
      if (!found || !ownerOnly(found.admin) || !freshMfa(found.session)) { message(res, send, 403, "只有唯一 Owner 且最近 15 分鐘內完成 MFA 的 Session 可以重設密碼。"); return true; }
      const target = state.admins.find(item => item.id === decodeURIComponent(resetMatch[1]));
      if (!target || target.id === state.ownerAdminId) { message(res, send, 400, "不能透過一般管理員重設流程重設唯一 Owner。"); return true; }
      const temporaryPassword = newTemporaryPassword();
      target.password_hash = await hashPassword(temporaryPassword);
      target.must_change_password = true;
      state.sessions = state.sessions.filter(s => s.adminId !== target.id);
      state.factors = state.factors.filter(f => f.adminId !== target.id);
      state.recoveryCodes = state.recoveryCodes.filter(c => c.adminId !== target.id);
      audit(state, found.admin, "admin.password.reset", { targetAdminId: target.id });
      await saveState(state);
      response(res, send, 200, { temporaryPassword }); return true;
    });
  }

  if (path === "/api/v1/admin/audit" && method === "GET") {
    const state = await loadState();
    const found = findSession(state, req);
    if (!found || (!found.admin.roles.includes("owner") && !found.admin.roles.includes("security_auditor"))) { message(res, send, 403, "沒有安全審計權限。"); return true; }
    return response(res, send, 200, { events: state.audit.slice(0, 500) });
  }

  message(res, send, 404, "找不到管理 API 路由。");
  return true;
}
