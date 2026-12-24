import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { readFile, rm } from "node:fs/promises";
import { generateKey, readKey, readPrivateKey, createMessage, sign } from "openpgp";
import { createHmac } from "node:crypto";
import { canonicalJson, calculateCommitment, PROJECT_ID, MANIFEST_SCHEMA } from "../src/manifest.mjs";

const port = 43179;
const rpcPort = 43180;
const root = new URL("..", import.meta.url);
const dataFile = `/tmp/plan-b-api-test-${process.pid}.json`;
const adminAuthFile = `/tmp/plan-b-api-admin-${process.pid}.json`;
const queueDir = `/tmp/plan-b-api-queue-${process.pid}`;
const releasedDir = `/tmp/plan-b-api-released-${process.pid}`;
const base = `http://127.0.0.1:${port}`;
let child;
let rpcServer;
let ownerPrivateKey;
let ownerPublicKey;
let ownerFingerprint;
let ownerCookie;

before(async () => {
  const generated = await generateKey({ type: "ecc", curve: "ed25519", userIDs: [{ name: "PLAN B TEST OWNER" }], format: "armored" });
  ownerPrivateKey = await readPrivateKey({ armoredKey: generated.privateKey });
  ownerPublicKey = generated.publicKey;
  ownerFingerprint = (await readKey({ armoredKey: ownerPublicKey })).getFingerprint().toUpperCase();
  rpcServer = createServer((req, res) => {
    let raw = "";
    req.on("data", chunk => { raw += chunk; });
    req.on("end", () => {
      const payload = JSON.parse(raw || "{}");
      const fixtureWallet = "0x2222222222222222222222222222222222222222";
      const fixtureReceiver = "0x1111111111111111111111111111111111111111";
      const fixtureHash = "0x" + "a".repeat(64);
      const results = {
        eth_getBalance: "0x16345785d8a0000",
        eth_chainId: "0x61",
        eth_getTransactionByHash: {
          hash: fixtureHash, from: fixtureWallet, to: fixtureReceiver,
          value: "0x" + (200000000000000n).toString(16)
        },
        eth_getTransactionReceipt: { status: "0x1", blockNumber: "0x10" },
        eth_blockNumber: "0x11"
      };
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ jsonrpc: "2.0", id: payload.id, result: results[payload.method] ?? "0x1" }));
    });
  });
  await new Promise(resolve => rpcServer.listen(rpcPort, "127.0.0.1", resolve));
  child = spawn(process.execPath, ["src/server.mjs"], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      PLANB_DATA_FILE: dataFile,
      QUEUE_DIR: queueDir,
      RELEASED_DIR: releasedDir,
      OWNER_PUBLIC_KEY_ARMORED: ownerPublicKey,
      OWNER_PUBLIC_KEY_FINGERPRINT: ownerFingerprint,
      PLANB_ADMIN_TOKEN: "planb-test-owner-token-0123456789-abcd",
      PLANB_ADMIN_AUTH_FILE: adminAuthFile,
      PLANB_OWNER_USERNAME: "planb-test-owner",
      PLANB_OWNER_INITIAL_PASSWORD: "Initial-Owner-Password-2026!",
      PLANB_OWNER_DISPLAY_NAME: "PLAN B Test Owner",
      PLANB_ADMIN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64url"),
      WRITE_RATE_MAX: "100",
      READ_RATE_MAX: "500",
      CORS_ORIGIN: "https://preview.example,https://prod.example,http://localhost:3000",
      PLANB_TESTNET_PAYMENT_ADDRESS: "0x1111111111111111111111111111111111111111",
      PLANB_TESTNET_RPC_URL: `http://127.0.0.1:${rpcPort}`
    },
    stdio: "ignore"
  });
  for (let i = 0; i < 50; i++) {
    try { const response = await fetch(base + "/health"); if (response.ok) return; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error("PLAN B API did not start");
});

after(async () => {
  child?.kill("SIGTERM");
  await new Promise(resolve => rpcServer?.close(resolve));
  await Promise.all([dataFile, adminAuthFile, queueDir, releasedDir].map((path) => rm(path, { recursive: true, force: true })));
});

function totp(secret) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0, current = 0;
  const bytes = [];
  for (const char of secret) {
    current = (current << 5) | alphabet.indexOf(char);
    bits += 5;
    if (bits >= 8) { bytes.push((current >>> (bits - 8)) & 255); bits -= 8; }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const digest = createHmac("sha1", Buffer.from(bytes)).update(counter).digest();
  const offset = digest[digest.length - 1] & 15;
  const binary = ((digest[offset] & 127) << 24) | ((digest[offset + 1] & 255) << 16) | ((digest[offset + 2] & 255) << 8) | (digest[offset + 3] & 255);
  return String(binary % 1_000_000).padStart(6, "0");
}

async function ensureOwnerSession() {
  if (ownerCookie) return ownerCookie;
  await fetch(base + "/api/v1/admin/bootstrap/status");
  const login = await fetch(base + "/api/v1/admin/auth/login", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "planb-test-owner", password: "Initial-Owner-Password-2026!" })
  });
  assert.equal(login.status, 200);
  ownerCookie = login.headers.get("set-cookie").split(";")[0];
  const changed = await fetch(base + "/api/v1/admin/auth/change-password", {
    method: "POST", headers: { "content-type": "application/json", cookie: ownerCookie },
    body: JSON.stringify({ currentPassword: "Initial-Owner-Password-2026!", newPassword: "New-Strong-Owner-Password-2026!" })
  });
  assert.equal(changed.status, 200);
  const enrolled = await fetch(base + "/api/v1/admin/auth/mfa/enroll", {
    method: "POST", headers: { "content-type": "application/json", cookie: ownerCookie },
    body: JSON.stringify({ label: "CI Owner authenticator" })
  });
  assert.equal(enrolled.status, 200);
  const factor = await enrolled.json();
  const verified = await fetch(base + "/api/v1/admin/auth/mfa/verify", {
    method: "POST", headers: { "content-type": "application/json", cookie: ownerCookie },
    body: JSON.stringify({ factorId: factor.factorId, code: totp(factor.secret) })
  });
  assert.equal(verified.status, 200);
  return ownerCookie;
}

async function makeSignedManifest(round = "20261221") {
  const payload = { round, mainNumbers: [1, 2, 3, 4, 5, 6], specialNumber: 7, nonce: "a".repeat(64) };
  const unsigned = {
    schema: MANIFEST_SCHEMA,
    project: PROJECT_ID,
    round,
    releaseAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    commitment: { algorithm: "SHA-256", value: calculateCommitment(payload) },
    envelope: {
      algorithm: "RSA-OAEP-256+A256GCM",
      wrappedKey: Buffer.alloc(384, 7).toString("base64"),
      iv: Buffer.alloc(12, 8).toString("base64"),
      tag: Buffer.alloc(16, 9).toString("base64"),
      ciphertext: Buffer.from("encrypted-only-test-payload").toString("base64")
    }
  };
  const message = await createMessage({ text: canonicalJson(unsigned) });
  const armored = await sign({ message, signingKeys: ownerPrivateKey, detached: true, format: "armored" });
  return { ...unsigned, signature: { algorithm: "OpenPGP-detached", armored } };
}

test("health and PGP/brand settings", async () => {
  const unauthorized = await fetch(base + "/api/settings", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ brandName: "UNAUTHORIZED" })
  });
  assert.equal(unauthorized.status, 401);
  const legacyTokenOnly = await fetch(base + "/api/settings", {
    method: "PUT", headers: { "content-type": "application/json", authorization: "Bearer planb-test-owner-token-0123456789-abcd" },
    body: JSON.stringify({ brandName: "TOKEN-BYPASS-MUST-FAIL" })
  });
  assert.equal(legacyTokenOnly.status, 401, "Static bearer token must not authorize legacy administrative routes");
  const health = await fetch(base + "/health");
  const healthData = await health.json();
  assert.equal(healthData.mode, "signed-encrypted-draws");

  const productionOrigin = await fetch(base + "/health", { headers: { origin: "https://prod.example" } });
  assert.equal(productionOrigin.headers.get("access-control-allow-origin"), "https://prod.example");
  const previewPreflight = await fetch(base + "/api/draws", {
    method: "OPTIONS",
    headers: { origin: "https://preview.example", "access-control-request-method": "POST" }
  });
  assert.equal(previewPreflight.status, 204);
  assert.equal(previewPreflight.headers.get("access-control-allow-origin"), "https://preview.example");
  const rejectedOrigin = await fetch(base + "/health", { headers: { origin: "https://not-allowed.example" } });
  assert.equal(rejectedOrigin.headers.get("access-control-allow-origin"), null);
  const save = await fetch(base + "/api/settings", {
    method: "PUT",
    headers: { "content-type": "application/json", cookie: await ensureOwnerSession() },
    body: JSON.stringify({ brandName: "PLAN B DEMO", pgpPublicKey: ownerPublicKey, drawTime: "20:30" })
  });
  const settings = await save.json();
  assert.equal(settings.brandName, "PLAN B DEMO");
  assert.equal(settings.pgpPublicKey, ownerPublicKey);
  assert.equal(settings.drawTime, "20:30");

  const unrelatedKey = await generateKey({ type: "ecc", curve: "ed25519", userIDs: [{ name: "UNRELATED TEST KEY" }], format: "armored" });
  const mismatched = await fetch(base + "/api/settings", {
    method: "PUT",
    headers: { "content-type": "application/json", cookie: await ensureOwnerSession() },
    body: JSON.stringify({ pgpPublicKey: unrelatedKey.publicKey })
  });
  assert.equal(mismatched.status, 400);
});

test("ticket payment config is testnet-only and rejects BNB mainnet requests", async () => {
  const configResponse = await fetch(base + "/api/v1/testnet/payments/config");
  assert.equal(configResponse.status, 200);
  const config = await configResponse.json();
  assert.equal(config.chainId, 97);
  assert.equal(config.currency, "tBNB");
  assert.equal(config.unitPriceWei, "100000000000000");
  assert.equal(config.paymentAddress, "0x1111111111111111111111111111111111111111");

  const mainnetAttempt = await fetch(base + "/api/v1/testnet/payments/verify", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chainId: 56,
      txHash: "0x" + "a".repeat(64),
      wallet: "0x2222222222222222222222222222222222222222",
      mainNumbers: [1, 2, 3, 4, 5, 6],
      specialNumber: 7
    })
  });
  assert.equal(mainnetAttempt.status, 400);
  assert.match((await mainnetAttempt.json()).error, /Chain ID 97/);

  const invalidSummaryWallet = await fetch(base + "/api/v1/testnet/wallet/summary?wallet=invalid");
  assert.equal(invalidSummaryWallet.status, 400);
  const summaryResponse = await fetch(base + "/api/v1/testnet/wallet/summary?wallet=0x2222222222222222222222222222222222222222");
  assert.equal(summaryResponse.status, 200);
  const summary = await summaryResponse.json();
  assert.equal(summary.chainId, 97);
  assert.equal(summary.currency, "tBNB");
  assert.equal(summary.balance, "0.10000000");
  assert.equal(summary.balanceAvailable, true);
  assert.equal(summary.purchaseCount, 0);
  assert.deepEqual(summary.purchases, []);
  const invalidWallet = await fetch(base + "/api/v1/testnet/tickets?wallet=invalid");
  assert.equal(invalidWallet.status, 400);
  const emptyHistory = await fetch(base + "/api/v1/testnet/tickets?wallet=0x2222222222222222222222222222222222222222");
  assert.equal(emptyHistory.status, 200);
  assert.deepEqual((await emptyHistory.json()).tickets, []);
});

test("API accepts only OWNER-signed encrypted manifests and queues no plaintext numbers", async () => {
  const manifest = await makeSignedManifest();
  const create = await fetch(base + "/api/draws", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: await ensureOwnerSession() },
    body: JSON.stringify({ manifest })
  });
  assert.equal(create.status, 201);
  const draw = await create.json();
  assert.equal(draw.round, "20261221");
  assert.equal(draw.status, "scheduled");

  const queued = await readFile(`${queueDir}/20261221.json`, "utf8");
  assert.equal(queued.includes('"mainNumbers"'), false);
  assert.equal(queued.includes('"specialNumber"'), false);

  const records = await fetch(base + "/api/draws");
  const listed = await records.json();
  assert.equal(listed[0].status, "scheduled");
  assert.equal(listed[0].brandName, "PLAN B DEMO");
  assert.equal(Object.hasOwn(listed[0], "mainNumbers"), false);

  const next = await fetch(base + "/api/draws/next");
  assert.equal((await next.json()).round, "20261221");

  const duplicate = await fetch(base + "/api/draws", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: await ensureOwnerSession() },
    body: JSON.stringify({ manifest })
  });
  assert.equal(duplicate.status, 409);

  const unauthorizedComplete = await fetch(base + "/api/draws/20261221/complete", { method: "POST" });
  assert.equal(unauthorizedComplete.status, 401);
  const complete = await fetch(base + "/api/draws/20261221/complete", { method: "POST", headers: { cookie: await ensureOwnerSession() } });
  assert.equal(complete.status, 409);

  const concurrentManifests = await Promise.all([makeSignedManifest("20261224"), makeSignedManifest("20261225")]);
  const authenticatedCookie = await ensureOwnerSession();
  const concurrentResults = await Promise.all(concurrentManifests.map((item) => fetch(base + "/api/draws", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: authenticatedCookie },
    body: JSON.stringify({ manifest: item })
  })));
  assert.deepEqual(concurrentResults.map((response) => response.status), [201, 201]);
  const afterConcurrent = await fetch(base + "/api/draws");
  const rounds = (await afterConcurrent.json()).map((item) => item.round);
  assert.ok(rounds.includes("20261224") && rounds.includes("20261225"), "Concurrent API writes must not lose either scheduled draw");
});

test("pre-payment quotes bind 1–20 ticket groups, wallet, draw, and exact wei totals", async () => {
  const wallet = "0x2222222222222222222222222222222222222222";
  const makeGroup = (offset) => ({
    mainNumbers: [1, 2, 3, 4, 5, 6].map(n => ((n + offset - 1) % 49) + 1),
    specialNumber: ((7 + offset - 1) % 49) + 1
  });
  const one = await fetch(base + "/api/v1/testnet/payments/quote", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chainId: 97, wallet, tickets: [makeGroup(0)] })
  });
  assert.equal(one.status, 201);
  const oneQuote = await one.json();
  assert.equal(oneQuote.ticketCount, 1);
  assert.equal(oneQuote.totalAmountWei, "100000000000000");
  assert.equal(oneQuote.chainId, 97);
  assert.equal(oneQuote.wallet, wallet);
  assert.equal(oneQuote.draw.round, "20261221");
  assert.ok(oneQuote.expiresAt > Date.now());

  const twenty = await fetch(base + "/api/v1/testnet/payments/quote", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chainId: 97, wallet, tickets: Array.from({ length: 20 }, (_, i) => makeGroup(i)) })
  });
  assert.equal(twenty.status, 201);
  const twentyQuote = await twenty.json();
  assert.equal(twentyQuote.ticketCount, 20);
  assert.equal(twentyQuote.totalAmountWei, "2000000000000000");

  const tooMany = await fetch(base + "/api/v1/testnet/payments/quote", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chainId: 97, wallet, tickets: Array.from({ length: 21 }, (_, i) => makeGroup(i)) })
  });
  assert.equal(tooMany.status, 400);

  const invalidNumbers = await fetch(base + "/api/v1/testnet/payments/quote", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chainId: 97, wallet, tickets: [{ mainNumbers: [1, 1, 2, 3, 4, 5], specialNumber: 6 }] })
  });
  assert.equal(invalidNumbers.status, 400);

  const wrongChain = await fetch(base + "/api/v1/testnet/payments/quote", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chainId: 56, wallet, tickets: [makeGroup(0)] })
  });
  assert.equal(wrongChain.status, 400);

  const multiQuoteResponse = await fetch(base + "/api/v1/testnet/payments/quote", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chainId: 97, wallet, tickets: [makeGroup(0), makeGroup(1)] })
  });
  assert.equal(multiQuoteResponse.status, 201);
  const multiQuote = await multiQuoteResponse.json();
  assert.equal(multiQuote.totalAmountWei, "200000000000000");
  const paymentHash = "0x" + "a".repeat(64);
  const confirmed = await fetch(base + "/api/v1/testnet/payments/verify", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chainId: 97, txHash: paymentHash, wallet, quoteId: multiQuote.quoteId })
  });
  assert.equal(confirmed.status, 201);
  const confirmedOrder = await confirmed.json();
  assert.equal(confirmedOrder.ticketCount, 2);
  assert.equal(confirmedOrder.ticketIds.length, 2);
  assert.equal(confirmedOrder.payment.amountWei, "200000000000000");
  assert.equal(confirmedOrder.tickets.length, 2);

  const replay = await fetch(base + "/api/v1/testnet/payments/verify", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chainId: 97, txHash: paymentHash, wallet, quoteId: multiQuote.quoteId })
  });
  assert.equal(replay.status, 409);
});

test("API rejects plaintext draw submissions and invalid OWNER signatures", async () => {
  const scheduledAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const plaintext = await fetch(base + "/api/draws", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: await ensureOwnerSession() },
    body: JSON.stringify({ round: "20261222", mainNumbers: [1, 2, 3, 4, 5, 6], specialNumber: 7, scheduledAt })
  });
  assert.equal(plaintext.status, 400);

  const manifest = await makeSignedManifest("20261223");
  manifest.round = "20269999";
  const invalid = await fetch(base + "/api/draws", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: await ensureOwnerSession() },
    body: JSON.stringify({ manifest })
  });
  assert.equal(invalid.status, 401);
});

test("API enforces the request body size limit in bytes", async () => {
  const oversized = await fetch(base + "/api/draws", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: await ensureOwnerSession() },
    body: "x".repeat(1024 * 1024 + 1)
  });
  assert.equal(oversized.status, 413);
});
