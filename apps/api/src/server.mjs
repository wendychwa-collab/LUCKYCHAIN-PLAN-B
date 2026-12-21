import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const port = Number(process.env.PORT || 4000);
const dataFile = resolve(process.env.PLANB_DATA_FILE || "./data/plan-b.json");
const adminToken = process.env.PLANB_ADMIN_TOKEN || "";
const defaultState = { settings: { brandName: "LUCKYCHAIN" }, draws: [] };

async function load() {
  try { return JSON.parse(await readFile(dataFile, "utf8")); }
  catch { return structuredClone(defaultState); }
}
async function save(state) {
  await mkdir(dirname(dataFile), { recursive: true });
  await writeFile(dataFile, JSON.stringify(state, null, 2), "utf8");
}
function send(res, status, data) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": process.env.CORS_ORIGIN || "*", "access-control-allow-headers": "content-type, authorization", "access-control-allow-methods": "GET,POST,PUT,OPTIONS" });
  res.end(JSON.stringify(data));
}
async function body(req) {
  let raw = ""; for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}
const server = createServer(async (req, res) => {
  if (req.method === "OPTIONS") return send(res, 204, {});
  const url = new URL(req.url || "/", "http://localhost");
  if (req.method === "GET" && url.pathname === "/health") return send(res, 200, { ok: true, service: "luckychain-plan-b-api", version: "0.1.0" });
  if (adminToken && url.pathname.startsWith("/api/admin") && req.headers.authorization !== `Bearer ${adminToken}`) return send(res, 401, { error: "Unauthorized" });
  const state = await load();
  if (req.method === "GET" && url.pathname === "/api/settings") return send(res, 200, state.settings);
  if (req.method === "PUT" && url.pathname === "/api/settings") {
    const input = await body(req); const brandName = String(input.brandName || "").trim();
    if (!brandName || brandName.length > 48) return send(res, 400, { error: "品牌名称必须为 1–48 个字符" });
    state.settings = { ...state.settings, brandName }; await save(state); return send(res, 200, state.settings);
  }
  if (req.method === "GET" && url.pathname === "/api/draws") return send(res, 200, state.draws);
  if (req.method === "POST" && url.pathname === "/api/draws") {
    const input = await body(req);
    const round = String(input.round || "").trim();
    const mainNumbers = input.mainNumbers;
    const specialNumber = Number(input.specialNumber);
    const numbers = Array.isArray(mainNumbers) ? mainNumbers.map(Number) : [];
    if (!/^\d{1,32}$/.test(round) || BigInt(round) <= 0n || numbers.length !== 6 || numbers.some(n => !Number.isInteger(n) || n < 1 || n > 49) || !Number.isInteger(specialNumber) || specialNumber < 1 || specialNumber > 49 || new Set([...numbers, specialNumber]).size !== 7) return send(res, 400, { error: "期数或号码无效；七个号码必须为 1–49 且不可重复" });
    const brandName = state.settings.brandName || "LUCKYCHAIN";
    const existing = state.draws.find(d => d.round === round);
    if (existing) {
      const sameInput = existing.brandName === brandName && JSON.stringify(existing.mainNumbers) === JSON.stringify(numbers) && existing.specialNumber === specialNumber;
      if (sameInput && existing.status === "draft") return send(res, 200, existing);
      return send(res, 409, { error: "该期数已经存在" });
    }
    const description = `${brandName}｜第 ${round} 期｜平码：${numbers.map(n => String(n).padStart(2,"0")).join("、")}｜特码：${String(specialNumber).padStart(2,"0")}`;
    const draw = { brandName, round, mainNumbers: numbers, specialNumber, description, createdAt: new Date().toISOString(), status: "draft", txHash: null };
    state.draws.unshift(draw); await save(state); return send(res, 201, draw);
  }
  if (req.method === "POST" && url.pathname.startsWith("/api/draws/") && url.pathname.endsWith("/confirm")) {
    const round = decodeURIComponent(url.pathname.split("/")[3] || "");
    const input = await body(req); const draw = state.draws.find(d => d.round === round);
    if (!draw) return send(res, 404, { error: "找不到该期数" });
    if (!/^0x[a-fA-F0-9]{64}$/.test(String(input.txHash || ""))) return send(res, 400, { error: "交易哈希格式无效" });
    draw.status = "published"; draw.txHash = input.txHash; draw.publishedAt = new Date().toISOString(); await save(state); return send(res, 200, draw);
  }
  return send(res, 404, { error: "Not found" });
});
server.listen(port, "0.0.0.0", () => console.log(`PLAN B API listening on :${port}`));
