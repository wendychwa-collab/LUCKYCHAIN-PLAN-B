import test from "node:test";
import assert from "node:assert/strict";
import { multiplyAtomicByMultiplier } from "../src/postgres-store.mjs";

test("multiplies integer atomic stake by decimal multiplier without floating point", () => {
  assert.equal(multiplyAtomicByMultiplier("100000000000000", "2.5"), "250000000000000");
  assert.equal(multiplyAtomicByMultiplier("100000000000000", "10"), "1000000000000000");
});

test("rounds half up to the smallest atomic unit", () => {
  assert.equal(multiplyAtomicByMultiplier("1", "0.5"), "1");
  assert.equal(multiplyAtomicByMultiplier("1", "0.49"), "0");
});

test("rejects malformed or excessive precision multipliers", () => {
  assert.throws(() => multiplyAtomicByMultiplier("100", "-1"), /invalid/);
  assert.throws(() => multiplyAtomicByMultiplier("100", "1.123456789"), /invalid/);
});
