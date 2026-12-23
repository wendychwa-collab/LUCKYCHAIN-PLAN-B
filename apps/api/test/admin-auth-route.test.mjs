import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tempDir = await mkdtemp(join(tmpdir(), "planb-admin-route-"));
process.env.PLANB_ADMIN_AUTH_FILE = join(tempDir, "admin-auth.json");
const { handleAdminAuthRoute } = await import("../src/admin-auth.mjs");

function makeRequest(method, path) {
  return {
    method,
    headers: {},
    socket: { remoteAddress: "127.0.0.1" },
    url: path
  };
}

function makeSender() {
  const responses = [];
  const send = (_res, status, data) => { responses.push({ status, data }); };
  return { send, responses };
}

test("public prize-pool route signals handled after one response", async () => {
  const { send, responses } = makeSender();
  const handled = await handleAdminAuthRoute(
    makeRequest("GET", "/api/v1/prize-pool/current"),
    {},
    new URL("https://local.test/api/v1/prize-pool/current"),
    send,
    async () => ({})
  );
  assert.equal(handled, true);
  assert.equal(responses.length, 1);
  assert.equal(responses[0].status, 200);
});

test("admin route signals handled after one response when session is absent", async () => {
  const { send, responses } = makeSender();
  const handled = await handleAdminAuthRoute(
    makeRequest("GET", "/api/v1/admin/manual-special-signer/access"),
    {},
    new URL("https://local.test/api/v1/admin/manual-special-signer/access"),
    send,
    async () => ({})
  );
  assert.equal(handled, true);
  assert.equal(responses.length, 1);
  assert.equal(responses[0].status, 401);
});

test("unknown admin route still terminates routing after its 404 response", async () => {
  const { send, responses } = makeSender();
  const handled = await handleAdminAuthRoute(
    makeRequest("GET", "/api/v1/admin/not-a-real-route"),
    {},
    new URL("https://local.test/api/v1/admin/not-a-real-route"),
    send,
    async () => ({})
  );
  assert.equal(handled, true);
  assert.equal(responses.length, 1);
  assert.equal(responses[0].status, 404);
});

test.after(async () => {
  await rm(tempDir, { recursive: true, force: true });
});
