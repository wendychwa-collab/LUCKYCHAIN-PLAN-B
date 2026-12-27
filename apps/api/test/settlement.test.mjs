import test from "node:test";
import assert from "node:assert/strict";
import { reconcileTicket, validatePublishedDraw } from "../src/settlement.mjs";

const draw = {
  round: "20261223001",
  version: 1,
  status: "completed",
  mainNumbers: [1, 2, 3, 4, 5, 6],
  specialNumber: 7
};

function ticket(overrides = {}) {
  return {
    ticketId: "ticket-001",
    round: draw.round,
    mainNumbers: [1, 2, 3, 4, 5, 6],
    specialNumber: 8,
    ...overrides
  };
}

test("six main numbers wins first prize even when special number misses", () => {
  const result = reconcileTicket(ticket(), draw);
  assert.equal(result.prizeLevel, "FIRST");
  assert.equal(result.matchedMainCount, 6);
  assert.equal(result.specialMatched, false);
  assert.deepEqual(result.matchedMainNumbers, [1, 2, 3, 4, 5, 6]);
});

test("five main numbers plus special number wins second prize", () => {
  const result = reconcileTicket(ticket({
    mainNumbers: [1, 2, 3, 4, 5, 8],
    specialNumber: 7
  }), draw);
  assert.equal(result.prizeLevel, "SECOND");
  assert.equal(result.matchedMainCount, 5);
  assert.equal(result.specialMatched, true);
});

test("partial matches without the second-prize combination are not winners", () => {
  const result = reconcileTicket(ticket({
    mainNumbers: [1, 2, 3, 4, 8, 9],
    specialNumber: 7
  }), draw);
  assert.equal(result.prizeLevel, "NONE");
  assert.equal(result.isWinner, false);
  assert.deepEqual(result.matchedMainNumbers, [1, 2, 3, 4]);
});

test("same ticket and draw version produce the same idempotency key", () => {
  const first = reconcileTicket(ticket(), draw);
  const retry = reconcileTicket(ticket(), draw);
  assert.equal(first.idempotencyKey, retry.idempotencyKey);
});

test("a corrected draw version creates a distinct settlement key", () => {
  const corrected = reconcileTicket(ticket(), { ...draw, version: 2 });
  assert.notEqual(reconcileTicket(ticket(), draw).idempotencyKey, corrected.idempotencyKey);
});

test("rejects a ticket bound to a different round", () => {
  assert.throws(() => reconcileTicket(ticket({ round: "20261223002" }), draw), /round does not match/);
});

test("rejects duplicate or invalid draw numbers", () => {
  assert.throws(() => validatePublishedDraw({ ...draw, mainNumbers: [1, 2, 3, 4, 5, 5] }), /unique integers/);
});

test("does not reconcile a scheduled or unreleased draw", () => {
  assert.throws(() => reconcileTicket(ticket(), { ...draw, status: "scheduled" }), /Only a released draw/);
});
