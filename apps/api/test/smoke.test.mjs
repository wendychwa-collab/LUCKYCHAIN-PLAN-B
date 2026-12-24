import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { readFile, rm } from "node:fs/promises";
import { generateKey, readKey, readPrivateKey, createMessage, sign } from "openpgp";
import { canonicalJson, calculateCommitment, PROJECT_ID, MANIFEST_SCHEMA } from "../src/manifest.mjs";

const port = 43179;
const rpcPort = 43180;
const root = new URL("..", import.meta.url);
const dataFile = `/tmp/plan-b-api-test-${process.pid}.json`;
const queueDir = `/tmp/plan-b-api-queue-${process.pid}`;
const releasedDir = `/tmp/plan-b-api-released-${process.pid}`;
const base = `http://127.0.0.1:${port}`;
let child;
let rpcServer;
let ownerPrivateKey;
let ownerPublicKey;
let ownerFingerprint;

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
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ jsonrpc: "2.0", id: payload.id, result: payload.method === "eth_getBalance" ? "0x16345785d8a0000" : "0x1" }));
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
  await Promise.all([dataFile, queueDir, releasedDir].map((path) => rm(path, { recursive: true, force: true })));
});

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
    headers: { "content-type": "application/json", authorization: "Bearer planb-test-owner-token-0123456789-abcd" },
    body: JSON.stringify({ brandName: "PLAN B DEMO", pgpPublicKey: ownerPublicKey, drawTime: "20:30" })
  });
  const settings = await save.json();
  assert.equal(settings.brandName, "PLAN B DEMO");
  assert.equal(settings.pgpPublicKey, ownerPublicKey);
  assert.equal(settings.drawTime, "20:30");

  const unrelatedKey = await generateKey({ type: "ecc", curve: "ed25519", userIDs: [{ name: "UNRELATED TEST KEY" }], format: "armored" });
  const mismatched = await fetch(base + "/api/settings", {
    method: "PUT",
    headers: { "content-type": "application/json", authorization: "Bearer planb-test-owner-token-0123456789-abcd" },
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
    headers: { "content-type": "application/json", authorization: "Bearer planb-test-owner-token-0123456789-abcd" },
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
    headers: { "content-type": "application/json", authorization: "Bearer planb-test-owner-token-0123456789-abcd" },
    body: JSON.stringify({ manifest })
  });
  assert.equal(duplicate.status, 409);

  const unauthorizedComplete = await fetch(base + "/api/draws/20261221/complete", { method: "POST" });
  assert.equal(unauthorizedComplete.status, 401);
  const complete = await fetch(base + "/api/draws/20261221/complete", { method: "POST", headers: { authorization: "Bearer planb-test-owner-token-0123456789-abcd" } });
  assert.equal(complete.status, 409);

  const concurrentManifests = await Promise.all([makeSignedManifest("20261224"), makeSignedManifest("20261225")]);
  const concurrentResults = await Promise.all(concurrentManifests.map((item) => fetch(base + "/api/draws", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer planb-test-owner-token-0123456789-abcd" },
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
  assert.equal(oneQuote.draw.round, "20261224");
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
});

test("API rejects plaintext draw submissions and invalid OWNER signatures", async () => {
  const scheduledAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const plaintext = await fetch(base + "/api/draws", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer planb-test-owner-token-0123456789-abcd" },
    body: JSON.stringify({ round: "20261222", mainNumbers: [1, 2, 3, 4, 5, 6], specialNumber: 7, scheduledAt })
  });
  assert.equal(plaintext.status, 400);

  const manifest = await makeSignedManifest("20261223");
  manifest.round = "20269999";
  const invalid = await fetch(base + "/api/draws", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer planb-test-owner-token-0123456789-abcd" },
    body: JSON.stringify({ manifest })
  });
  assert.equal(invalid.status, 401);
});

test("API enforces the request body size limit in bytes", async () => {
  const oversized = await fetch(base + "/api/draws", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer planb-test-owner-token-0123456789-abcd" },
    body: "x".repeat(1024 * 1024 + 1)
  });
  assert.equal(oversized.status, 413);
});
