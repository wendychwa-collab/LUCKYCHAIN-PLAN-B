import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { unlink } from "node:fs/promises";

const port = 43179;
const dataFile = `/tmp/plan-b-api-test-${process.pid}.json`;
let child;
const base = `http://127.0.0.1:${port}`;

before(async () => {
  child = spawn(process.execPath, ["src/server.mjs"], { cwd: new URL("..", import.meta.url), env: { ...process.env, PORT: String(port), PLANB_DATA_FILE: dataFile }, stdio: "ignore" });
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(base + "/health"); if (r.ok) return; } catch {}
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error("PLAN B API did not start");
});
after(async () => { child?.kill("SIGTERM"); try { await unlink(dataFile); } catch {} });

test("health and editable brand settings", async () => {
  const health = await fetch(base + "/health");
  assert.equal((await health.json()).ok, true);
  const save = await fetch(base + "/api/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ brandName: "PLAN B DEMO" }) });
  assert.equal((await save.json()).brandName, "PLAN B DEMO");
});
test("manual draw validation, duplicate prevention and publish confirmation", async () => {
  const bad = await fetch(base + "/api/draws", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ round: "20261221", mainNumbers: [1,2,3,4,5,6], specialNumber: 6 }) });
  assert.equal(bad.status, 400);
  const create = await fetch(base + "/api/draws", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ round: "20261221", mainNumbers: [1,2,3,4,5,6], specialNumber: 7 }) });
  assert.equal(create.status, 201);
  const draw = await create.json();
  assert.match(draw.description, /^PLAN B DEMO/);
  const duplicate = await fetch(base + "/api/draws", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ round: "20261221", mainNumbers: [8,9,10,11,12,13], specialNumber: 14 }) });
  assert.equal(duplicate.status, 409);
  const confirm = await fetch(base + "/api/draws/20261221/confirm", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ txHash: "0x" + "a".repeat(64) }) });
  assert.equal((await confirm.json()).status, "published");
});
