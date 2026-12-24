import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile, link, unlink, rename, appendFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID, timingSafeEqual, createHash } from "node:crypto";
import * as openpgp from "openpgp";
import { PROJECT_ID, calculateCommitment, validateEncryptedManifest, verifyOwnerSignature } from "./manifest.mjs";
import { handleAdminAuthRoute, authorizeAdminSession, recordAdminAudit } from "./admin-auth.mjs";
import { paginateWalletTickets } from "./history-pagination.mjs";
import { reconcileTicket } from "./settlement.mjs";
import { createPostgresStore } from "./postgres-store.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const port = Number(process.env.PORT || 4000);
const dataFile = resolve(repoRoot, process.env.PLANB_DATA_FILE || "./data/plan-b.json");
const queueDir = resolve(repoRoot, process.env.QUEUE_DIR || "./data/queue");
const releasedDir = resolve(repoRoot, process.env.RELEASED_DIR || "./data/released");
const auditFile = resolve(repoRoot, process.env.AUDIT_LOG_FILE || "./data/audit.ndjson");
const rateBuckets = new Map();
const RATE_WINDOW_MS = Math.max(10_000, Number(process.env.RATE_LIMIT_WINDOW_MS || 60_000));
const allowedCorsOrigins = new Set((process.env.CORS_ORIGIN || "http://localhost:3000").split(",").map((origin) => origin.trim()).filter(Boolean));
const READ_RATE_MAX = Math.max(30, Number(process.env.READ_RATE_MAX || 300));
const WRITE_RATE_MAX = Math.max(3, Number(process.env.WRITE_RATE_MAX || 10));
const publicKeyFile = process.env.OWNER_PUBLIC_KEY_FILE ? resolve(repoRoot, process.env.OWNER_PUBLIC_KEY_FILE) : "";
const encryptionPublicKeyFile = process.env.DRAW_ENCRYPTION_PUBLIC_KEY_FILE ? resolve(repoRoot, process.env.DRAW_ENCRYPTION_PUBLIC_KEY_FILE) : "";
const defaultState = { settings: { brandName: "LUCKYCHAIN", pgpPublicKey: "", drawTime: "21:00", timezone: "Asia/Shanghai" }, draws: [], payments: [], tickets: [], settlements: [], paymentQuotes: [] };
const postgresStore = process.env.DATABASE_URL
  ? await createPostgresStore({ legacyStatePath: dataFile, defaultState })
  : null;
if (process.env.PLANB_REQUIRE_POSTGRES === "true" && !postgresStore) {
  throw new Error("PLANB_REQUIRE_POSTGRES=true but DATABASE_URL is not configured; refusing ephemeral storage");
}
let cryptoWorker;
let cryptoWorkerStatus = "disabled";
let drawSyncTimer;
let storageReady = !postgresStore;
let mutationQueue = Promise.resolve();

function withMutationLock(task) {
  const run = () => postgresStore ? postgresStore.withAdvisoryLock(task) : task();
  const result = mutationQueue.then(run, run);
  mutationQueue = result.catch(() => {});
  return result;
}

async function load() {
  if (postgresStore) {
    const parsed = await postgresStore.loadState();
    return { ...structuredClone(defaultState), ...parsed, settings: { ...defaultState.settings, ...(parsed.settings || {}) }, draws: Array.isArray(parsed.draws) ? parsed.draws : [], payments: Array.isArray(parsed.payments) ? parsed.payments : [], tickets: Array.isArray(parsed.tickets) ? parsed.tickets : [], settlements: Array.isArray(parsed.settlements) ? parsed.settlements : [], paymentQuotes: Array.isArray(parsed.paymentQuotes) ? parsed.paymentQuotes : [] };
  }
  try {
    const parsed = JSON.parse(await readFile(dataFile, "utf8"));
    return { ...structuredClone(defaultState), ...parsed, settings: { ...defaultState.settings, ...(parsed.settings || {}) }, draws: Array.isArray(parsed.draws) ? parsed.draws : [], payments: Array.isArray(parsed.payments) ? parsed.payments : [], tickets: Array.isArray(parsed.tickets) ? parsed.tickets : [], settlements: Array.isArray(parsed.settlements) ? parsed.settlements : [], paymentQuotes: Array.isArray(parsed.paymentQuotes) ? parsed.paymentQuotes : [] };
  } catch (error) {
    if (error?.code === "ENOENT") return structuredClone(defaultState);
    throw error;
  }
}
async function save(state) {
  if (postgresStore) {
    await postgresStore.saveState(state);
    return;
  }
  await mkdir(dirname(dataFile), { recursive: true });
  const temp = dataFile + ".tmp-" + randomUUID();
  await writeFile(temp, JSON.stringify(state, null, 2), { encoding: "utf8", mode: 0o600, flag: "wx" });
  try { await rename(temp, dataFile); } finally { await unlink(temp).catch(() => {}); }
}
function rateLimit(req) {
  if (req.url === "/health") return null;
  const isWrite = ["POST", "PUT", "PATCH", "DELETE"].includes(req.method || "");
  const authorization = String(req.headers.authorization || "");
  const identity = isWrite && authorization
    ? "admin:" + createHash("sha256").update(authorization).digest("hex")
    : "peer:" + String(req.socket.remoteAddress || "unknown");
  const key = (isWrite ? "write:" : "read:") + identity;
  const now = Date.now();
  if (rateBuckets.size > 10_000) {
    for (const [bucketKey, value] of rateBuckets) {
      if (now - value.startedAt >= RATE_WINDOW_MS) rateBuckets.delete(bucketKey);
    }
    if (rateBuckets.size > 12_000) rateBuckets.clear();
  }
  let bucket = rateBuckets.get(key);
  if (!bucket || now - bucket.startedAt >= RATE_WINDOW_MS) {
    bucket = { startedAt: now, count: 0 };
    rateBuckets.set(key, bucket);
  }
  bucket.count += 1;
  const limit = isWrite ? WRITE_RATE_MAX : READ_RATE_MAX;
  if (bucket.count <= limit) return null;
  return Math.max(1, Math.ceil((RATE_WINDOW_MS - (now - bucket.startedAt)) / 1000));
}

function auditWrite(req, res, requestId) {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method || "")) return;
  const authorization = String(req.headers.authorization || "");
  const tokenFingerprint = authorization.startsWith("Bearer ")
    ? createHash("sha256").update(authorization.slice(7)).digest("hex")
    : null;
  const remoteAddressHash = createHash("sha256")
    .update(String(req.socket.remoteAddress || "unknown"))
    .digest("hex");
  res.once("finish", () => {
    const entry = {
      timestamp: new Date().toISOString(),
      requestId,
      method: req.method,
      path: String(req.url || "").split("?")[0],
      status: res.statusCode,
      actor: tokenFingerprint ? "bearer-token" : "anonymous",
      tokenFingerprint,
      remoteAddressHash
    };
    void (async () => {
      if (postgresStore) {
        await postgresStore.appendAudit(entry);
        return;
      }
      await mkdir(dirname(auditFile), { recursive: true, mode: 0o700 });
      await appendFile(auditFile, JSON.stringify(entry) + "\n", { encoding: "utf8", mode: 0o600 });
    })().catch((error) => console.error("PLAN B audit append failed:", error?.code || "unknown"));
  });
}

function send(res, status, data) {
  const headers = {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-headers": "content-type, authorization, x-csrf-token",
    "access-control-allow-methods": "GET,POST,PUT,OPTIONS",
    "vary": "Origin",
    "cache-control": "no-store"
  };
  const origin = String(res.planbOrigin || "");
  if (origin && allowedCorsOrigins.has(origin)) headers["access-control-allow-origin"] = origin;
  res.writeHead(status, headers);
  res.end(status === 204 ? undefined : JSON.stringify(data));
}
async function body(req) {
  let raw = "";
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1024 * 1024) throw Object.assign(new Error("Request body exceeds 1 MB"), { statusCode: 413 });
    raw += chunk;
  }
  try { return raw ? JSON.parse(raw) : {}; }
  catch { throw Object.assign(new Error("Request body must be valid JSON"), { statusCode: 400 }); }
}
function adminAuthError(req) {
  const expected = process.env.PLANB_ADMIN_TOKEN || "";
  if (Buffer.byteLength(expected, "utf8") < 32) return { status: 503, error: "PLANB_ADMIN_TOKEN must contain at least 32 bytes; administrative writes are disabled" };
  const header = String(req.headers.authorization || "");
  const supplied = header.startsWith("Bearer ") ? header.slice(7) : "";
  const expectedBytes = Buffer.from(expected);
  const suppliedBytes = Buffer.from(supplied);
  if (expectedBytes.length !== suppliedBytes.length || !timingSafeEqual(expectedBytes, suppliedBytes)) {
    return { status: 401, error: "Owner API authorization is required" };
  }
  return null;
}
async function ownerPublicKey() {
  if (process.env.OWNER_PUBLIC_KEY_ARMORED) return process.env.OWNER_PUBLIC_KEY_ARMORED;
  if (!publicKeyFile) throw new Error("OWNER_PUBLIC_KEY_FILE or OWNER_PUBLIC_KEY_ARMORED is required");
  return readFile(publicKeyFile, "utf8");
}
async function verifyReleasedRecord(released) {
  const armored = await ownerPublicKey();
  const fingerprint = process.env.OWNER_PUBLIC_KEY_FINGERPRINT;
  await verifyOwnerSignature(released?.signedManifest, armored, fingerprint);
  const signed = released.signedManifest;
  const metadata = validateEncryptedManifest(signed, { requireFuture: false });
  const releaseVersion = Number(released.releaseVersion || 1);
  if (!Number.isInteger(releaseVersion) || releaseVersion < 1 ||
      Number(signed.releaseVersion || 1) !== releaseVersion ||
      (releaseVersion === 1 && signed.supersedesVersion != null) ||
      (releaseVersion > 1 && Number(signed.supersedesVersion) !== releaseVersion - 1) ||
      (releaseVersion > 1 && Number(released.supersedesVersion) !== releaseVersion - 1)) {
    throw new Error("Released draw version chain is invalid");
  }
  if (released?.schema !== "planb.released-draw.v1" || released.project !== PROJECT_ID) throw new Error("Released record schema or project identifier is invalid");
  if (String(released.round) !== metadata.round || String(signed.round) !== metadata.round) throw new Error("Released round does not match signed manifest");
  if (released.scheduledAt !== metadata.releaseAt) throw new Error("Released schedule timestamp does not match signed manifest");
  if (Date.now() < Date.parse(metadata.releaseAt)) throw new Error("Release timestamp has not been reached");
  const releasedAt = Date.parse(released.releasedAt);
  if (!Number.isFinite(releasedAt) || releasedAt < Date.parse(metadata.releaseAt)) throw new Error("Released timestamp is invalid or precedes the signed release time");
  const calculated = calculateCommitment({
    round: String(released.round),
    mainNumbers: released.mainNumbers,
    specialNumber: released.specialNumber,
    nonce: released.nonce
  });
  if (calculated !== metadata.commitment || released.commitment !== metadata.commitment) throw new Error("Released draw commitment verification failed");
  if (!Array.isArray(released.mainNumbers) || released.mainNumbers.length !== 6 ||
      [...released.mainNumbers, released.specialNumber].some((n) => !Number.isInteger(n) || n < 1 || n > 49) ||
      new Set([...released.mainNumbers, released.specialNumber]).size !== 7) {
    throw new Error("Released draw numbers are invalid");
  }
  return true;
}
async function syncCompletedDraws(state) {
  let changed = false;
  const knownKeys = new Set(state.settlements.map(item => item.idempotencyKey));
  for (const draw of state.draws) {
    const released = await readReleased(draw.round, draw.releaseVersion || 1);
    if (!released) continue;
    if (draw.status !== "completed") {
      draw.status = "completed";
      draw.completedAt = released.releasedAt;
      changed = true;
    }
    for (const ticket of state.tickets.filter(item => String(item.round || "") === String(draw.round))) {
      const result = reconcileTicket(ticket, {
        round: String(draw.round),
        version: Number(draw.releaseVersion || 1),
        status: "completed",
        mainNumbers: released.mainNumbers,
        specialNumber: released.specialNumber
      });
      if (knownKeys.has(result.idempotencyKey)) continue;
      state.settlements.push({
        ...result,
        settledAt: new Date().toISOString(),
        payoutStatus: result.isWinner ? "pending-prize-amount-rule" : "no-prize"
      });
      knownKeys.add(result.idempotencyKey);
      changed = true;
    }
  }
  if (changed) await save(state);
  return changed;
}
async function readReleased(round, version = 1) {
  const normalizedRound = String(round || "");
  const releaseVersion = Number(version || 1);
  if (!/^\d{1,32}$/.test(normalizedRound) || BigInt(normalizedRound) <= 0n ||
      !Number.isInteger(releaseVersion) || releaseVersion < 1) throw new Error("Release round or version identifier is invalid");
  const fileName = releaseVersion > 1
    ? normalizedRound + ".v" + releaseVersion + ".json"
    : normalizedRound + ".json";
  try {
    const released = JSON.parse(await readFile(join(releasedDir, fileName), "utf8"));
    await verifyReleasedRecord(released);
    return released;
  } catch (error) {
    if (error?.code === "ENOENT") {
      if (postgresStore) {
        const durableRelease = await postgresStore.getReleaseRecord(normalizedRound, releaseVersion);
        if (durableRelease) await verifyReleasedRecord(durableRelease);
        return durableRelease;
      }
      return null;
    }
    throw error;
  }
}

const TESTNET_CHAIN_ID = 97;
const TICKET_PRICE_WEI = 100000000000000n;
const EVM_ADDRESS = /^0x[a-fA-F0-9]{40}$/;
const TX_HASH = /^0x[a-fA-F0-9]{64}$/;

async function rpc(method, params = []) {
  const endpoint = process.env.PLANB_TESTNET_RPC_URL || "https://data-seed-prebsc-1-s1.bnbchain.org:8545";
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(10_000)
  });
  if (!response.ok) throw Object.assign(new Error("BNB Testnet RPC is unavailable"), { statusCode: 503 });
  const payload = await response.json();
  if (payload.error) throw Object.assign(new Error("BNB Testnet RPC rejected the verification request"), { statusCode: 503 });
  return payload.result;
}

function testnetPaymentConfig() {
  const paymentAddress = String(process.env.PLANB_TESTNET_PAYMENT_ADDRESS || "").trim();
  if (!EVM_ADDRESS.test(paymentAddress)) return null;
  return { chainId: TESTNET_CHAIN_ID, currency: "tBNB", unitPriceWei: TICKET_PRICE_WEI.toString(), paymentAddress };
}

async function verifyTestnetPayment(input) {
  const config = testnetPaymentConfig();
  if (!config) throw Object.assign(new Error("Testnet payment receiver is not configured"), { statusCode: 503 });
  if (Number(input.chainId) !== TESTNET_CHAIN_ID) throw Object.assign(new Error("Only BNB Testnet (Chain ID 97) is accepted"), { statusCode: 400 });
  const txHash = String(input.txHash || "").trim();
  const wallet = String(input.wallet || "").trim();
  if (!TX_HASH.test(txHash) || !EVM_ADDRESS.test(wallet)) throw Object.assign(new Error("Transaction hash or wallet address is invalid"), { statusCode: 400 });
  const expectedAmountWei = BigInt(String(input.expectedAmountWei || TICKET_PRICE_WEI.toString()));
  if (expectedAmountWei <= 0n) throw Object.assign(new Error("Payment quote amount is invalid"), { statusCode: 400 });
  const networkChainId = await rpc("eth_chainId");
  if (BigInt(networkChainId) !== 97n) throw Object.assign(new Error("Configured RPC endpoint is not BNB Testnet; payment rejected"), { statusCode: 503 });
  const [tx, receipt] = await Promise.all([
    rpc("eth_getTransactionByHash", [txHash]),
    rpc("eth_getTransactionReceipt", [txHash])
  ]);
  if (!tx || !receipt) throw Object.assign(new Error("Transaction is not yet visible on BNB Testnet"), { statusCode: 409 });
  if (String(tx.from || "").toLowerCase() !== wallet.toLowerCase()) throw Object.assign(new Error("Transaction sender does not match the submitted wallet"), { statusCode: 400 });
  if (String(tx.to || "").toLowerCase() !== config.paymentAddress.toLowerCase()) throw Object.assign(new Error("Transaction recipient does not match the configured testnet receiver"), { statusCode: 400 });
  if (BigInt(tx.value || "0x0") !== expectedAmountWei) throw Object.assign(new Error("Payment amount does not match the confirmed order quote"), { statusCode: 400 });
  if (BigInt(receipt.status || "0x0") !== 1n) throw Object.assign(new Error("Testnet payment transaction failed"), { statusCode: 400 });
  const latestBlock = BigInt(await rpc("eth_blockNumber"));
  const receiptBlock = BigInt(receipt.blockNumber);
  if (latestBlock < receiptBlock || latestBlock - receiptBlock < 1n) {
    throw Object.assign(new Error("Payment needs at least one block confirmation"), { statusCode: 409 });
  }
  return { txHash, wallet, paymentAddress: config.paymentAddress, chainId: TESTNET_CHAIN_ID, currency: "tBNB", amountWei: expectedAmountWei.toString(), blockNumber: receiptBlock.toString() };
}

async function enqueueManifest(manifest) {
  const armored = await ownerPublicKey();
  try {
    await verifyOwnerSignature(manifest, armored, process.env.OWNER_PUBLIC_KEY_FINGERPRINT);
  } catch (error) {
    error.statusCode = 401;
    throw error;
  }
  const metadata = validateEncryptedManifest(manifest);
  if (Number(manifest.releaseVersion || 1) !== 1 || manifest.supersedesVersion != null) {
    throw Object.assign(new Error("Initial draw submissions must use releaseVersion 1 without a superseded version"), { statusCode: 400 });
  }
  const originalState = await load();
  if (originalState.draws.some((draw) => draw.round === metadata.round)) {
    throw Object.assign(new Error("该期数已经存在"), { statusCode: 409 });
  }

  const draw = {
    round: metadata.round,
    commitment: metadata.commitment,
    scheduledAt: metadata.releaseAt,
    status: "scheduled",
    createdAt: new Date().toISOString()
  };
  const nextState = structuredClone(originalState);
  nextState.draws.unshift(draw);
  await mkdir(queueDir, { recursive: true, mode: 0o700 });
  const target = join(queueDir, metadata.round + ".json");
  const temp = target + ".tmp-" + process.pid + "-" + Date.now();
  await writeFile(temp, JSON.stringify(manifest, null, 2), { flag: "wx", mode: 0o600 });
  let stateSaved = false;
  let queueSaved = false;
  try {
    await save(nextState);
    stateSaved = true;
    if (postgresStore) {
      await postgresStore.saveQueuedManifest(metadata.round, manifest);
      queueSaved = true;
    }
    await link(temp, target);
    return draw;
  } catch (error) {
    if (queueSaved) await postgresStore.rejectQueuedManifest(metadata.round).catch(() => {});
    if (stateSaved) await save(originalState).catch(() => {});
    if (error?.code === "EEXIST") {
      throw Object.assign(new Error("该期数已经进入开奖队列"), { statusCode: 409 });
    }
    throw error;
  } finally {
    await unlink(temp).catch(() => {});
  }
}

const server = createServer(async (req, res) => {
  const requestId = randomUUID();
  res.planbOrigin = String(req.headers.origin || "");
  res.setHeader("x-request-id", requestId);
  auditWrite(req, res, requestId);
  try {
    if (!storageReady && req.url !== "/health") {
      return send(res, 503, { error: "Durable storage initialization is incomplete; requests are temporarily disabled" });
    }
    const retryAfter = rateLimit(req);
    if (retryAfter !== null) {
      res.setHeader("retry-after", String(retryAfter));
      return send(res, 429, { error: "Rate limit exceeded", requestId });
    }
    if (req.method === "OPTIONS") return send(res, 204, {});
    const url = new URL(req.url || "/", "http://localhost");
    if (await handleAdminAuthRoute(req, res, url, send, body)) return;

    if (url.pathname === "/api/v1/draws/encryption-key" && req.method === "GET") {
      if (!encryptionPublicKeyFile) return send(res, 503, { error: "Draw encryption public key is not configured" });
      const publicKeyPem = await readFile(encryptionPublicKeyFile, "utf8");
      return send(res, 200, { algorithm: "RSA-OAEP-256", keyType: "RSA-3072", publicKeyPem });
    }

    const correctionMatch = url.pathname.match(/^\/api\/v1\/admin\/draws\/(\d{1,32})\/corrections$/);
    if (correctionMatch && req.method === "POST") {
      const origin = String(req.headers.origin || "");
      if (origin && !allowedCorsOrigins.has(origin)) return send(res, 403, { message: "管理請求來源未獲允許。" });
      const access = await authorizeAdminSession(req, { owner: true, requireFreshMfa: true });
      if (!access.ok) return send(res, access.status, { message: access.message });
      if (!postgresStore) return send(res, 503, { message: "更正版本必須使用持久化 PostgreSQL；目前暫不接受更正。" });
      const input = await body(req);
      const manifest = input.manifest;
      const reason = String(input.reason || "").trim();
      const round = String(correctionMatch[1]);
      if (reason.length < 8 || reason.length > 500) {
        return send(res, 400, { message: "更正原因必須為 8–500 個字元。" });
      }
      if (!manifest || typeof manifest !== "object" || String(manifest.round) !== round) {
        return send(res, 400, { message: "更正 manifest 的期號必須與指定期號一致。" });
      }
      try {
        await verifyOwnerSignature(manifest, await ownerPublicKey(), process.env.OWNER_PUBLIC_KEY_FINGERPRINT);
      } catch {
        return send(res, 401, { message: "OWNER PGP 簽名驗證失敗。" });
      }
      const metadata = validateEncryptedManifest(manifest);
      const releaseAt = Date.parse(metadata.releaseAt);
      const timeParts = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
      }).formatToParts(new Date(releaseAt));
      const clock = Object.fromEntries(timeParts.map(part => [part.type, part.value]));
      if (clock.hour !== "21" || clock.minute !== "00" || clock.second !== "00") {
        return send(res, 400, { message: "更正版本也必須安排在台北時間 GMT+8 每日 21:00:00 釋出。" });
      }
      const version = Number(manifest.releaseVersion);
      const supersedesVersion = Number(manifest.supersedesVersion);
      if (!Number.isInteger(version) || version < 2 || !Number.isInteger(supersedesVersion) ||
          supersedesVersion !== version - 1) {
        return send(res, 400, { message: "更正版本必須明確標記 releaseVersion 與 supersedesVersion。" });
      }
      return await withMutationLock(async () => {
        const state = await load();
        const draw = state.draws.find(item => String(item.round) === round);
        if (!draw || draw.status !== "completed") return send(res, 409, { message: "只有已正式釋出的期數才能提交更正。" });
        const currentVersion = Number(draw.releaseVersion || 1);
        if (currentVersion !== supersedesVersion || version !== currentVersion + 1) {
          return send(res, 409, { message: "更正版本不是目前正式版本的下一版；請重新載入期數狀態。" });
        }
        const currentRelease = await readReleased(round, currentVersion);
        if (!currentRelease) return send(res, 409, { message: "找不到目前正式釋出的版本，拒絕建立更正。" });
        const target = join(queueDir, round + ".v" + version + ".json");
        const temp = target + ".tmp-" + process.pid + "-" + Date.now();
        await mkdir(queueDir, { recursive: true, mode: 0o700 });
        await writeFile(temp, JSON.stringify(manifest, null, 2), { flag: "wx", mode: 0o600 });
        try {
          const queued = await postgresStore.queueCorrection({
            round, fromVersion: currentVersion, toVersion: version, reason, manifest,
            actorId: access.session?.userId || access.session?.username || "owner"
          });
          try { await link(temp, target); }
          catch (error) {
            if (error?.code !== "EEXIST") throw error;
            const existing = JSON.parse(await readFile(target, "utf8"));
            if (existing.commitment?.value !== manifest.commitment?.value) throw error;
          }
          await recordAdminAudit(req, "draw.correction.queued", {
            round, fromVersion: currentVersion, toVersion: version, reason,
            commitment: manifest.commitment.value
          });
          return send(res, 202, { message: "更正版本已加入 SoftHSM 加密佇列；原始版本保留不變。", correction: queued });
        } catch (error) {
          await postgresStore.restoreQueuedFiles(queueDir).catch(() => {});
          throw error;
        } finally {
          await unlink(temp).catch(() => {});
        }
      });
    }

    if (url.pathname === "/api/v1/admin/prize-rules" && req.method === "GET") {
      const origin = String(req.headers.origin || "");
      if (origin && !allowedCorsOrigins.has(origin)) return send(res, 403, { message: "管理請求來源未獲允許。" });
      const access = await authorizeAdminSession(req, { owner: true, requireFreshMfa: true });
      if (!access.ok) return send(res, access.status, { message: access.message });
      if (!postgresStore) return send(res, 200, { current: null, latest: null, storage: "json-ephemeral" });
      return send(res, 200, { current: await postgresStore.getActivePrizeRule(), latest: await postgresStore.getLatestPrizeRule(), storage: "postgresql" });
    }
    if (url.pathname === "/api/v1/admin/prize-rules" && req.method === "POST") {
      const origin = String(req.headers.origin || "");
      if (origin && !allowedCorsOrigins.has(origin)) return send(res, 403, { message: "管理請求來源未獲允許。" });
      const access = await authorizeAdminSession(req, { owner: true, requireFreshMfa: true });
      if (!access.ok) return send(res, access.status, { message: access.message });
      if (!postgresStore) return send(res, 503, { message: "奖金规则需要持久化 PostgreSQL。" });
      const input = await body(req);
      const saved = await withMutationLock(() => postgresStore.createPrizeRuleVersion({
        firstPrizeMultiplier: input.firstPrizeMultiplier,
        secondPrizeMultiplier: input.secondPrizeMultiplier,
        actorId: access.session?.userId || access.session?.username || "owner"
      }));
      await recordAdminAudit(req, "draw.prize-rules.created", { version: saved.version, rulePayload: saved.rulePayload });
      return send(res, 201, { message: "新的不可变奖金规则版本已生效；只影响之后购买的注单。", rule: saved });
    }

    if (url.pathname === "/api/v1/admin/draws" && req.method === "GET") {
      const origin = String(req.headers.origin || "");
      if (origin && !allowedCorsOrigins.has(origin)) return send(res, 403, { message: "管理請求來源未獲允許。" });
      const access = await authorizeAdminSession(req, { owner: true, requireFreshMfa: true });
      if (!access.ok) return send(res, access.status, { message: access.message });
      const state = await withMutationLock(async () => {
        const current = await load();
        await syncCompletedDraws(current);
        return current;
      });
      const draws = [];
      for (const item of state.draws) {
        const released = item.status === "completed" ? await readReleased(item.round, item.releaseVersion || 1) : null;
        draws.push({
          round: item.round, commitment: item.commitment, scheduledAt: item.scheduledAt,
          status: released ? "completed" : item.status, releaseVersion: Number(item.releaseVersion || 1),
          correctionPending: Boolean(item.correctionPending), createdAt: item.createdAt,
          ...(released ? { mainNumbers: released.mainNumbers, specialNumber: released.specialNumber, releasedAt: released.releasedAt } : {})
        });
      }
      return send(res, 200, { draws });
    }

    if (url.pathname === "/api/v1/admin/draws" && req.method === "POST") {
      const origin = String(req.headers.origin || "");
      if (origin && !allowedCorsOrigins.has(origin)) return send(res, 403, { message: "管理請求來源未獲允許。" });
      const access = await authorizeAdminSession(req, { owner: true, requireFreshMfa: true });
      if (!access.ok) return send(res, access.status, { message: access.message });
      const input = await body(req);
      if (!input.manifest || typeof input.manifest !== "object") {
        return send(res, 400, { message: "請上傳線下產生的 PGP 簽名加密 manifest JSON；後台不接收明文開獎號碼。" });
      }
      const releaseAt = Date.parse(input.manifest.releaseAt || "");
      if (!Number.isFinite(releaseAt)) return send(res, 400, { message: "加密檔案缺少有效的 releaseAt 開獎時間。" });
      const timeParts = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
      }).formatToParts(new Date(releaseAt));
      const clock = Object.fromEntries(timeParts.map(part => [part.type, part.value]));
      if (clock.hour !== "21" || clock.minute !== "00" || clock.second !== "00") {
        return send(res, 400, { message: "開獎時間必須是台北時間 GMT+8 每日 21:00:00；請重新產生並簽署加密檔案。" });
      }
      const draw = await withMutationLock(() => enqueueManifest(input.manifest));
      await recordAdminAudit(req, "draw.manifest.queued", {
        round: draw.round, scheduledAt: draw.scheduledAt, commitment: draw.commitment,
        encryption: "RSA-OAEP-256+A256GCM", signature: "OpenPGP-detached"
      });
      return send(res, 201, { message: "已驗證 OWNER 簽名並加入 SoftHSM 定時解密佇列。", draw });
    }

    if (req.method === "GET" && url.pathname === "/health") {
      const workerRequired = process.env.START_CRYPTO_WORKER === "true";
      const healthy = !workerRequired || cryptoWorkerStatus === "running";
      const ready = healthy && storageReady;
      return send(res, ready ? 200 : 503, {
        ok: ready,
        service: "luckychain-plan-b-api",
        mode: "signed-encrypted-draws",
        cryptoWorker: cryptoWorkerStatus,
        storage: postgresStore ? "postgresql" : "json-ephemeral",
        storageReady,
        version: "0.5.0"
      });
    }
    if (req.method === "GET" && url.pathname === "/api/v1/testnet/payments/config") {
      const config = testnetPaymentConfig();
      if (!config) return send(res, 503, { error: "Testnet payment receiver is not configured" });
      return send(res, 200, config);
    }
    if (req.method === "GET" && url.pathname === "/api/v1/testnet/wallet/summary") {
      const wallet = String(url.searchParams.get("wallet") || "").trim();
      if (!EVM_ADDRESS.test(wallet)) return send(res, 400, { error: "A valid wallet address is required" });
      const state = await withMutationLock(async () => {
        const current = await load();
        await syncCompletedDraws(current);
        return current;
      });
      const walletTickets = state.tickets.filter((ticket) => ticket.payment?.wallet?.toLowerCase() === wallet.toLowerCase());
      const history = paginateWalletTickets(walletTickets, url);
      const settlementByTicket = new Map(state.settlements
        .filter(item => walletTickets.some(ticket => ticket.ticketId === item.ticketId))
        .sort((a, b) => String(a.settledAt).localeCompare(String(b.settledAt)))
        .map(item => [item.ticketId, item]));
      let balanceWei = null;
      try { balanceWei = await rpc("eth_getBalance", [wallet, "latest"]); } catch {}
      const wei = balanceWei === null ? null : BigInt(balanceWei || "0x0");
      const whole = wei === null ? null : wei / 1000000000000000000n;
      const fraction = wei === null ? null : (wei % 1000000000000000000n).toString().padStart(18, "0").slice(0, 8);
      return send(res, 200, {
        wallet,
        chainId: TESTNET_CHAIN_ID,
        currency: "tBNB",
        balanceWei: wei === null ? null : wei.toString(),
        balance: wei === null ? null : whole.toString() + "." + fraction,
        balanceAvailable: wei !== null,
        purchaseCount: history.totalCount,
        purchases: history.items.map(ticket => ({ ...ticket, settlement: settlementByTicket.get(ticket.ticketId) || null })),
        nextCursor: history.nextCursor,
        pageSize: history.limit
      });
    }
    if (req.method === "GET" && url.pathname === "/api/v1/testnet/tickets") {
      const wallet = String(url.searchParams.get("wallet") || "").trim();
      if (!EVM_ADDRESS.test(wallet)) return send(res, 400, { error: "A valid wallet address is required" });
      const state = await withMutationLock(async () => {
        const current = await load();
        await syncCompletedDraws(current);
        return current;
      });
      const walletTickets = state.tickets.filter((ticket) => ticket.payment?.wallet?.toLowerCase() === wallet.toLowerCase());
      const history = paginateWalletTickets(walletTickets, url);
      const settlementByTicket = new Map(state.settlements
        .filter(item => walletTickets.some(ticket => ticket.ticketId === item.ticketId))
        .sort((a, b) => String(a.settledAt).localeCompare(String(b.settledAt)))
        .map(item => [item.ticketId, item]));
      return send(res, 200, {
        tickets: history.items.map(ticket => ({ ...ticket, settlement: settlementByTicket.get(ticket.ticketId) || null })),
        totalCount: history.totalCount,
        nextCursor: history.nextCursor,
        pageSize: history.limit
      });
    }
    if (req.method === "POST" && url.pathname === "/api/v1/testnet/payments/quote") {
      const input = await body(req);
      const wallet = String(input.wallet || "").trim();
      if (Number(input.chainId) !== TESTNET_CHAIN_ID) return send(res, 400, { error: "Only BNB Testnet (Chain ID 97) is accepted" });
      if (!EVM_ADDRESS.test(wallet)) return send(res, 400, { error: "A valid wallet address is required" });
      if (!Array.isArray(input.tickets) || input.tickets.length < 1 || input.tickets.length > 20) {
        return send(res, 400, { error: "An order must contain between 1 and 20 ticket groups" });
      }
      const ticketGroups = input.tickets.map((ticket) => {
        const mainNumbers = ticket?.mainNumbers;
        const specialNumber = ticket?.specialNumber;
        if (!Array.isArray(mainNumbers) || mainNumbers.length !== 6 ||
            mainNumbers.some((n) => !Number.isInteger(n) || n < 1 || n > 49) ||
            new Set(mainNumbers).size !== 6 ||
            !Number.isInteger(specialNumber) || specialNumber < 1 || specialNumber > 49 ||
            mainNumbers.includes(specialNumber)) {
          throw Object.assign(new Error("Each ticket must contain six unique main numbers and one different special number"), { statusCode: 400 });
        }
        return { mainNumbers: [...mainNumbers].sort((a,b) => a-b), specialNumber };
      });
      return await withMutationLock(async () => {
        const state = await load();
        const assignedDraw = state.draws
          .filter((draw) => draw.status === "scheduled")
          .sort((a,b) => Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt))[0];
        if (!assignedDraw) return send(res, 409, { error: "目前沒有可接受投注的已排定期數，請稍後再試。" });
        const activePrizeRule = postgresStore ? await postgresStore.getActivePrizeRule() : null;
        if (postgresStore && !activePrizeRule) {
          return send(res, 503, { error: "尚未設定有效的一獎及二獎倍率；暫停接受新注單。" });
        }
        const config = testnetPaymentConfig();
        if (!config) return send(res, 503, { error: "Testnet payment receiver is not configured" });
        const quote = {
          quoteId: randomUUID(),
          wallet: wallet.toLowerCase(),
          chainId: TESTNET_CHAIN_ID,
          paymentAddress: config.paymentAddress,
          currency: "tBNB",
          unitPriceWei: TICKET_PRICE_WEI.toString(),
          totalAmountWei: (TICKET_PRICE_WEI * BigInt(ticketGroups.length)).toString(),
          ticketGroups,
          draw: { round: assignedDraw.round, scheduledAt: assignedDraw.scheduledAt },
          oddsSnapshot: activePrizeRule?.rulePayload || { status: "payout-odds-not-configured", lockedAtPurchase: true },
          prizeRuleVersion: activePrizeRule?.version ?? null,
          rulesVersion: "planb-draw-rules-v1",
          createdAt: new Date().toISOString(),
          expiresAt: Date.now() + 5 * 60 * 1000,
          usedAt: null
        };
        state.paymentQuotes = (state.paymentQuotes || []).filter(item => item.expiresAt > Date.now() || item.usedAt);
        state.paymentQuotes.unshift(quote);
        state.paymentQuotes = state.paymentQuotes.slice(0, 1000);
        await save(state);
        return send(res, 201, {
          quoteId: quote.quoteId, wallet: quote.wallet, chainId: quote.chainId,
          paymentAddress: quote.paymentAddress, currency: quote.currency,
          unitPriceWei: quote.unitPriceWei, totalAmountWei: quote.totalAmountWei,
          ticketCount: quote.ticketGroups.length, tickets: quote.ticketGroups,
          draw: quote.draw, prizeRuleVersion: quote.prizeRuleVersion,
          oddsSnapshot: quote.oddsSnapshot, expiresAt: quote.expiresAt
        });
      });
    }
    if (req.method === "POST" && url.pathname === "/api/v1/testnet/payments/verify") {
      const input = await body(req);
      if (Number(input.chainId) !== TESTNET_CHAIN_ID) return send(res, 400, { error: "Only BNB Testnet (Chain ID 97) is accepted" });
      return await withMutationLock(async () => {
        const txHash = String(input.txHash || "").toLowerCase();
        const wallet = String(input.wallet || "").trim().toLowerCase();
        const state = await load();
        const existing = state.payments.find((payment) => payment.txHash === txHash);
        if (existing) return send(res, 409, { error: "This transaction has already been used for an order", ticketIds: existing.ticketIds || [existing.ticketId].filter(Boolean) });
        const quote = (state.paymentQuotes || []).find(item => item.quoteId === String(input.quoteId || ""));
        if (!quote || quote.usedAt || quote.expiresAt <= Date.now()) return send(res, 409, { error: "Order quote is missing, expired, or already used. Please create a new order." });
        if (quote.wallet !== wallet) return send(res, 403, { error: "Order quote belongs to a different wallet" });
        if (quote.chainId !== TESTNET_CHAIN_ID || !Array.isArray(quote.ticketGroups) || quote.ticketGroups.length < 1 || quote.ticketGroups.length > 20) {
          return send(res, 400, { error: "Order quote is invalid" });
        }
        const verified = await verifyTestnetPayment({ ...input, expectedAmountWei: quote.totalAmountWei });
        const now = new Date().toISOString();
        const ticketIds = [];
        const newTickets = quote.ticketGroups.map(group => {
          const ticket = {
            ticketId: randomUUID(),
            round: quote.draw.round,
            drawScheduledAt: quote.draw.scheduledAt,
            mainNumbers: [...group.mainNumbers],
            specialNumber: group.specialNumber,
            payment: {
              ...verified,
              amountWei: quote.unitPriceWei,
              totalAmountWei: quote.totalAmountWei,
              quoteId: quote.quoteId,
              ticketCount: quote.ticketGroups.length
            },
            oddsSnapshot: quote.oddsSnapshot,
            prizeRuleVersion: quote.prizeRuleVersion,
            rulesVersion: quote.rulesVersion,
            createdAt: now,
            status: "testnet-paid"
          };
          ticketIds.push(ticket.ticketId);
          return ticket;
        });
        quote.usedAt = now;
        quote.txHash = verified.txHash.toLowerCase();
        state.payments.unshift({
          txHash: verified.txHash.toLowerCase(),
          ticketId: ticketIds[0],
          ticketIds,
          wallet: verified.wallet.toLowerCase(),
          amountWei: quote.totalAmountWei,
          quoteId: quote.quoteId,
          createdAt: now
        });
        state.tickets.unshift(...newTickets);
        await save(state);
        return send(res, 201, { tickets: newTickets, ticketIds, ticketCount: newTickets.length, payment: { ...verified, amountWei: quote.totalAmountWei, quoteId: quote.quoteId } });
      });
    }
    if (req.method === "GET" && url.pathname === "/api/crypto/public-key") {
      if (!encryptionPublicKeyFile) return send(res, 503, { error: "Draw encryption public key is not configured" });
      return send(res, 200, { publicKey: await readFile(encryptionPublicKeyFile, "utf8"), algorithm: "RSA-OAEP-256+A256GCM" });
    }
    if (req.method === "GET" && url.pathname === "/api/settings") {
      const state = await load();
      return send(res, 200, state.settings);
    }
    if (req.method === "PUT" && url.pathname === "/api/settings") {
      const authorization = await authorizeAdminSession(req, { owner: true, requireFreshMfa: true });
      if (!authorization.ok) return send(res, authorization.status, { error: authorization.message });
      const input = await body(req);
      return await withMutationLock(async () => {
        const state = await load();
        const brandName = input.brandName === undefined ? state.settings.brandName : String(input.brandName).trim();
        const pgpPublicKey = input.pgpPublicKey === undefined ? state.settings.pgpPublicKey : String(input.pgpPublicKey);
        const drawTime = input.drawTime === undefined ? state.settings.drawTime : String(input.drawTime);
        if (!brandName || brandName.length > 48) return send(res, 400, { error: "品牌名称必须为 1–48 个字符" });
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(drawTime)) return send(res, 400, { error: "开奖时间格式必须为 HH:mm" });
        if (pgpPublicKey.length > 30000) return send(res, 400, { error: "PGP 公钥内容过长" });
        if (pgpPublicKey) {
          try {
            const [submittedKey, pinnedKeyArmored] = await Promise.all([
              openpgp.readKey({ armoredKey: pgpPublicKey }),
              ownerPublicKey()
            ]);
            const pinnedKey = await openpgp.readKey({ armoredKey: pinnedKeyArmored });
            if (submittedKey.getFingerprint().toUpperCase() !== pinnedKey.getFingerprint().toUpperCase()) {
              return send(res, 400, { error: "保存的 PGP 公钥必须与服务器固定的 OWNER 公钥指纹一致" });
            }
          } catch {
            return send(res, 400, { error: "PGP 公钥格式无效或无法与服务器固定的 OWNER 公钥匹配" });
          }
        }
        state.settings = { ...state.settings, brandName, pgpPublicKey, drawTime, timezone: "Asia/Shanghai" };
        await save(state);
        return send(res, 200, state.settings);
      });
    }
    if (req.method === "GET" && url.pathname === "/api/draws") {
      const state = await withMutationLock(async () => {
        const current = await load();
        await syncCompletedDraws(current);
        return current;
      });
      const draws = [];
      for (const item of state.draws) {
        const released = await readReleased(item.round, item.releaseVersion || 1);
        if (!released && item.status === "completed") throw new Error("Completed draw release record is missing");
        draws.push(released ? { ...item, brandName: state.settings.brandName, status: "completed", mainNumbers: released.mainNumbers, specialNumber: released.specialNumber, releasedAt: released.releasedAt } : { ...item, brandName: state.settings.brandName });
      }
      return send(res, 200, draws);
    }
    if (req.method === "GET" && url.pathname === "/api/draws/next") {
      const state = await withMutationLock(async () => {
        const current = await load();
        await syncCompletedDraws(current);
        return current;
      });
      const todayTaipei = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(new Date());
      const completedToday = state.draws
        .filter(d => d.status === "completed" && new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(new Date(d.scheduledAt)) === todayTaipei)
        .sort((a, b) => Date.parse(b.scheduledAt) - Date.parse(a.scheduledAt))[0];
      const nextScheduled = state.draws.filter((d) => d.status === "scheduled").sort((a, b) => Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt))[0];
      const selected = completedToday || nextScheduled || null;
      if (selected?.status === "completed") {
        const released = await readReleased(selected.round, selected.releaseVersion || 1);
        return send(res, 200, released ? { ...selected, mainNumbers: released.mainNumbers, specialNumber: released.specialNumber, releasedAt: released.releasedAt } : null);
      }
      return send(res, 200, selected);
    }
    if (req.method === "POST" && url.pathname === "/api/draws") {
      const authorization = await authorizeAdminSession(req, { owner: true, requireFreshMfa: true });
      if (!authorization.ok) return send(res, authorization.status, { error: authorization.message });
      const input = await body(req);
      if (!input.manifest) return send(res, 400, { error: "必须提交 OWNER 签名的加密 manifest；API 不再接收明文开奖号码" });
      const draw = await withMutationLock(() => enqueueManifest(input.manifest));
      return send(res, 201, draw);
    }
    if (req.method === "POST" && url.pathname.startsWith("/api/draws/") && url.pathname.endsWith("/complete")) {
      const authorization = await authorizeAdminSession(req, { owner: true, requireFreshMfa: true });
      if (!authorization.ok) return send(res, authorization.status, { error: authorization.message });
      const round = decodeURIComponent(url.pathname.split("/")[3] || "");
      return await withMutationLock(async () => {
        const state = await load();
        const draw = state.draws.find((item) => item.round === round);
        if (!draw) return send(res, 404, { error: "找不到该期数" });
        const released = await readReleased(round, draw.releaseVersion || 1);
        if (!released) return send(res, 409, { error: "Worker 尚未释放经过签名及 commitment 验证的开奖结果" });
        draw.status = "completed";
        draw.completedAt = released.releasedAt;
        await save(state);
        return send(res, 200, { ...draw, mainNumbers: released.mainNumbers, specialNumber: released.specialNumber });
      });
    }
    return send(res, 404, { error: "Not found" });
  } catch (error) {
    const status = error?.statusCode || 500;
    if (status >= 500) console.error("PLAN B API request failed:", error);
    // A handler may fail after it has already written its response. Never try
    // to send a second set of headers: that throws ERR_HTTP_HEADERS_SENT and
    // can terminate the API process, invalidating every in-memory session.
    if (res.headersSent) {
      console.error("PLAN B API handler failed after response headers were sent.");
      if (!res.writableEnded) res.end();
      return;
    }
    return send(res, status, { error: status >= 500 ? "Internal server error" : (error?.message || "Request failed") });
  }
});

server.listen(port, "0.0.0.0", async () => {
  console.log(`PLAN B API listening on :${port}`);
  if (postgresStore) {
    try {
      const imported = await postgresStore.importQueueFiles(queueDir);
      const restored = await postgresStore.restoreQueuedFiles(queueDir);
      console.log("Imported " + imported + " legacy queue manifest(s); restored " + restored + " durable queued manifest(s).");
      await mkdir(releasedDir, { recursive: true, mode: 0o700 });
      for (const file of (await readdir(releasedDir)).filter(name => /^\d{1,32}(?:\.v(?:[2-9]|[1-9]\d+))?\.json$/.test(name))) {
        const record = JSON.parse(await readFile(join(releasedDir, file), "utf8"));
        const round = String(record.round || "");
        const version = Number(record.releaseVersion || 1);
        const expectedFile = version > 1 ? round + ".v" + version + ".json" : round + ".json";
        if (!/^\d{1,32}$/.test(round) || !Number.isInteger(version) || version < 1 || file !== expectedFile) {
          throw new Error("Released draw filename and version metadata do not match");
        }
        await verifyReleasedRecord(record);
        await postgresStore.withAdvisoryLock(async () => {
          await postgresStore.saveReleaseRecord(round, version, record);
          await postgresStore.reconcileRound(round, version, record);
        });
      }
      await postgresStore.saveState(await postgresStore.loadState());
      storageReady = true;
    } catch (error) {
      console.error("Unable to restore durable draw queue:", error?.message || "unknown");
      cryptoWorkerStatus = "error";
      storageReady = false;
    }
  }
  if (!storageReady) return;
  const syncReleasedDraws = () => withMutationLock(async () => {
    const state = await load();
    await syncCompletedDraws(state);
  }).catch(error => console.error("PLAN B scheduled draw reconciliation failed:", error?.message || "unknown"));
  if (!postgresStore) {
    void syncReleasedDraws();
    drawSyncTimer = setInterval(syncReleasedDraws, 5000);
    drawSyncTimer.unref?.();
  }
  if (process.env.START_CRYPTO_WORKER === "true") {
    cryptoWorkerStatus = "starting";
    const workerPath = resolve(repoRoot, "apps/crypto-worker/src/worker.mjs");
    cryptoWorker = spawn(process.execPath, [workerPath], {
      cwd: repoRoot,
      env: {
        ...process.env,
        QUEUE_DIR: queueDir,
        RELEASED_DIR: releasedDir,
        OWNER_PUBLIC_KEY_FILE: publicKeyFile || process.env.OWNER_PUBLIC_KEY_FILE || resolve(repoRoot, "keys/owner-public.asc")
      },
      stdio: ["ignore", "inherit", "inherit", "ipc"]
    });
    cryptoWorker.on("spawn", () => { cryptoWorkerStatus = "starting"; });
    cryptoWorker.on("message", (message) => {
      if (message?.type === "ready") cryptoWorkerStatus = "running";
    });
    cryptoWorker.on("error", (error) => { cryptoWorkerStatus = "error"; console.error("Crypto worker failed to start:", error); });
    cryptoWorker.on("exit", (code, signal) => {
      cryptoWorkerStatus = code === 0 ? "stopped" : "error";
      console.error("Crypto worker exited:", { code, signal });
    });
  }
});

function shutdown() {
  if (drawSyncTimer) clearInterval(drawSyncTimer);
  cryptoWorker?.kill("SIGTERM");
  server.close(async () => {
    await postgresStore?.close().catch(() => {});
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
