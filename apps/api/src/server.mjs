import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const port = Number(process.env.PORT || 4000);
const dataFile = resolve(process.env.PLANB_DATA_FILE || "./data/plan-b.json");
const defaultState = { settings: { brandName: "LUCKYCHAIN", pgpPublicKey: "", drawTime: "21:00", timezone: "Asia/Shanghai" }, draws: [] };

async function load() {
  try { return { ...structuredClone(defaultState), ...JSON.parse(await readFile(dataFile, "utf8")) }; }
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
async function body(req) { let raw = ""; for await (const chunk of req) raw += chunk; return raw ? JSON.parse(raw) : {}; }
function validNumbers(mainNumbers, specialNumber) {
  const main = Array.isArray(mainNumbers) ? mainNumbers.map(Number) : [];
  const special = Number(specialNumber);
  return main.length === 6 && main.every(n => Number.isInteger(n) && n >= 1 && n <= 49) &&
    Number.isInteger(special) && special >= 1 && special <= 49 && new Set([...main, special]).size === 7 ? { main, special } : null;
}

const server = createServer(async (req, res) => {
  try {
    if (req.method === "OPTIONS") return send(res, 204, {});
    const url = new URL(req.url || "/", "http://localhost");
    if (req.method === "GET" && url.pathname === "/health") return send(res, 200, { ok: true, service: "luckychain-plan-b-api", mode: "manual-scheduled-draw", version: "0.2.0" });
    const state = await load();
    if (req.method === "GET" && url.pathname === "/api/settings") return send(res, 200, state.settings);
    if (req.method === "PUT" && url.pathname === "/api/settings") {
      const input = await body(req);
      const brandName = input.brandName === undefined ? state.settings.brandName : String(input.brandName).trim();
      const pgpPublicKey = input.pgpPublicKey === undefined ? state.settings.pgpPublicKey : String(input.pgpPublicKey);
      const drawTime = input.drawTime === undefined ? state.settings.drawTime : String(input.drawTime);
      if (!brandName || brandName.length > 48) return send(res, 400, { error: "品牌名称必须为 1–48 个字符" });
      if (!/^([01]\\d|2[0-3]):[0-5]\\d$/.test(drawTime)) return send(res, 400, { error: "开奖时间格式必须为 HH:mm" });
      if (pgpPublicKey.length > 30000) return send(res, 400, { error: "PGP 公钥内容过长" });
      state.settings = { ...state.settings, brandName, pgpPublicKey, drawTime, timezone: "Asia/Shanghai" };
      await save(state); return send(res, 200, state.settings);
    }
    if (req.method === "GET" && url.pathname === "/api/draws") return send(res, 200, state.draws);
    if (req.method === "GET" && url.pathname === "/api/draws/next") {
      const next = state.draws.filter(d => d.status === "scheduled").sort((a,b) => Date.parse(a.scheduledAt)-Date.parse(b.scheduledAt))[0] || null;
      return send(res, 200, next);
    }
    if (req.method === "POST" && url.pathname === "/api/draws") {
      const input = await body(req);
      const round = String(input.round || "").trim();
      const numbers = validNumbers(input.mainNumbers, input.specialNumber);
      const scheduledAt = new Date(input.scheduledAt);
      if (!/^\\d{1,32}$/.test(round) || BigInt(round) <= 0n) return send(res, 400, { error: "期数格式无效" });
      if (!numbers) return send(res, 400, { error: "六个平码与一个特码必须是 1–49 的七个不同号码" });
      if (!input.scheduledAt || Number.isNaN(scheduledAt.getTime()) || scheduledAt.getTime() <= Date.now()) return send(res, 400, { error: "开奖时间必须是未来时间" });
      if (state.draws.some(d => d.round === round)) return send(res, 409, { error: "该期数已经存在" });
      const brandName = state.settings.brandName || "LUCKYCHAIN";
      const description = `${brandName}｜第 ${round} 期｜平码：${numbers.main.map(n => String(n).padStart(2,"0")).join("、")}｜特码：${String(numbers.special).padStart(2,"0")}`;
      const draw = { brandName, round, mainNumbers: numbers.main, specialNumber: numbers.special, description, scheduledAt: scheduledAt.toISOString(), timezone: "Asia/Shanghai", status: "scheduled", createdAt: new Date().toISOString() };
      state.draws.unshift(draw); await save(state); return send(res, 201, draw);
    }
    if (req.method === "POST" && url.pathname.startsWith("/api/draws/") && url.pathname.endsWith("/complete")) {
      const round = decodeURIComponent(url.pathname.split("/")[3] || "");
      const draw = state.draws.find(d => d.round === round);
      if (!draw) return send(res, 404, { error: "找不到该期数" });
      draw.status = "completed"; draw.completedAt = new Date().toISOString(); await save(state); return send(res, 200, draw);
    }
    return send(res, 404, { error: "Not found" });
  } catch (error) { return send(res, 500, { error: error?.message || "Internal server error" }); }
});
server.listen(port, "0.0.0.0", () => console.log(`PLAN B API listening on :${port}`));
