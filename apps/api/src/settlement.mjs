import { createHash } from "node:crypto";

export const DRAW_RULES_VERSION = "planb-draw-rules-v1";

function assertNumbers(numbers, label, expectedLength) {
  if (!Array.isArray(numbers) || numbers.length !== expectedLength ||
      numbers.some((value) => !Number.isInteger(value) || value < 1 || value > 49) ||
      new Set(numbers).size !== expectedLength) {
    throw new TypeError(`${label} must contain ${expectedLength} unique integers from 1 to 49`);
  }
}

export function validatePublishedDraw(draw) {
  if (!draw || typeof draw !== "object") throw new TypeError("A published draw is required");
  if (!/^\d{1,32}$/.test(String(draw.round || "")) || BigInt(draw.round) <= 0n) {
    throw new TypeError("Draw round is invalid");
  }
  if (!Number.isInteger(draw.version) || draw.version < 1) throw new TypeError("Draw version must be a positive integer");
  assertNumbers(draw.mainNumbers, "Draw mainNumbers", 6);
  if (!Number.isInteger(draw.specialNumber) || draw.specialNumber < 1 || draw.specialNumber > 49 ||
      draw.mainNumbers.includes(draw.specialNumber)) {
    throw new TypeError("Draw specialNumber must be unique and between 1 and 49");
  }
  if (draw.status !== "released" && draw.status !== "completed") {
    throw new TypeError("Only a released draw can be reconciled");
  }
  return true;
}

export function reconcileTicket(ticket, draw, rulesVersion = DRAW_RULES_VERSION) {
  validatePublishedDraw(draw);
  if (!ticket || typeof ticket !== "object" || !String(ticket.ticketId || "").trim()) {
    throw new TypeError("Ticket identity is required");
  }
  if (String(ticket.round || "") !== String(draw.round)) {
    throw new TypeError("Ticket round does not match the published draw");
  }
  assertNumbers(ticket.mainNumbers, "Ticket mainNumbers", 6);
  if (!Number.isInteger(ticket.specialNumber) || ticket.specialNumber < 1 || ticket.specialNumber > 49 ||
      ticket.mainNumbers.includes(ticket.specialNumber)) {
    throw new TypeError("Ticket specialNumber must be unique and between 1 and 49");
  }

  const drawMain = new Set(draw.mainNumbers);
  const matchedMainNumbers = ticket.mainNumbers.filter((number) => drawMain.has(number)).sort((a, b) => a - b);
  const specialMatched = ticket.specialNumber === draw.specialNumber;
  const prizeLevel = matchedMainNumbers.length === 6
    ? "FIRST"
    : matchedMainNumbers.length === 5 && specialMatched
      ? "SECOND"
      : "NONE";

  const idempotencyKey = createHash("sha256")
    .update([String(draw.round), String(draw.version), String(ticket.ticketId), rulesVersion].join(":"))
    .digest("hex");

  return Object.freeze({
    ticketId: String(ticket.ticketId),
    round: String(draw.round),
    drawVersion: draw.version,
    rulesVersion,
    matchedMainNumbers,
    matchedMainCount: matchedMainNumbers.length,
    specialMatched,
    prizeLevel,
    isWinner: prizeLevel !== "NONE",
    idempotencyKey
  });
}
