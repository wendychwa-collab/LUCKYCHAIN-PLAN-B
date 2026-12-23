export function paginateWalletTickets(allTickets, url) {
  const rawLimit = Number(url.searchParams.get("limit") || 6);
  if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 50) {
    throw Object.assign(new Error("limit must be an integer between 1 and 50"), { statusCode: 400 });
  }
  const cursorText = url.searchParams.get("cursor");
  let cursor = null;
  if (cursorText) {
    try {
      cursor = JSON.parse(Buffer.from(cursorText, "base64url").toString("utf8"));
      if (!cursor || typeof cursor.createdAt !== "string" || typeof cursor.ticketId !== "string" ||
          !Number.isFinite(Date.parse(cursor.createdAt)) || !cursor.ticketId) throw new Error("invalid");
    } catch {
      throw Object.assign(new Error("The wallet history cursor is invalid"), { statusCode: 400 });
    }
  }
  const ordered = [...allTickets].sort((a, b) =>
    String(b.createdAt).localeCompare(String(a.createdAt)) ||
    String(b.ticketId).localeCompare(String(a.ticketId))
  );
  const remaining = cursor ? ordered.filter(ticket =>
    String(ticket.createdAt) < cursor.createdAt ||
    (String(ticket.createdAt) === cursor.createdAt && String(ticket.ticketId) < cursor.ticketId)
  ) : ordered;
  const items = remaining.slice(0, rawLimit);
  const hasMore = remaining.length > items.length;
  const last = items.at(-1);
  const nextCursor = hasMore && last
    ? Buffer.from(JSON.stringify({ createdAt: last.createdAt, ticketId: last.ticketId })).toString("base64url")
    : null;
  return { items, totalCount: ordered.length, nextCursor, limit: rawLimit };
}
