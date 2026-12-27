import test from "node:test";
import assert from "node:assert/strict";
import { paginateWalletTickets } from "../src/history-pagination.mjs";

const rows = Array.from({ length: 14 }, (_, index) => ({
  ticketId: `ticket-${String(index + 1).padStart(2, "0")}`,
  createdAt: new Date(Date.UTC(2026, 11, 23, 12, 0, 14 - index)).toISOString()
}));

function url(query = "") {
  return new URL("https://local.test/history" + query);
}

test("returns six records and a stable cursor when more history exists", () => {
  const page = paginateWalletTickets(rows, url("?limit=6"));
  assert.equal(page.items.length, 6);
  assert.equal(page.totalCount, 14);
  assert.ok(page.nextCursor);
});

test("cursor pages do not repeat or skip records", () => {
  const first = paginateWalletTickets(rows, url("?limit=6"));
  const second = paginateWalletTickets(rows, url("?limit=6&cursor=" + encodeURIComponent(first.nextCursor)));
  const third = paginateWalletTickets(rows, url("?limit=6&cursor=" + encodeURIComponent(second.nextCursor)));
  const ids = [...first.items, ...second.items, ...third.items].map(row => row.ticketId);
  assert.equal(ids.length, 14);
  assert.equal(new Set(ids).size, 14);
  assert.equal(third.nextCursor, null);
});

test("same timestamp uses ticket id as a deterministic tie breaker", () => {
  const sameTime = [
    { ticketId: "c", createdAt: "2026-12-23T12:00:00.000Z" },
    { ticketId: "a", createdAt: "2026-12-23T12:00:00.000Z" },
    { ticketId: "b", createdAt: "2026-12-23T12:00:00.000Z" }
  ];
  const first = paginateWalletTickets(sameTime, url("?limit=2"));
  const second = paginateWalletTickets(sameTime, url("?limit=2&cursor=" + encodeURIComponent(first.nextCursor)));
  assert.deepEqual([...first.items, ...second.items].map(row => row.ticketId), ["c", "b", "a"]);
});

test("rejects malformed cursors and invalid limits", () => {
  assert.throws(() => paginateWalletTickets(rows, url("?limit=0")), /limit must be/);
  assert.throws(() => paginateWalletTickets(rows, url("?cursor=not-a-cursor")), /cursor is invalid/);
});
