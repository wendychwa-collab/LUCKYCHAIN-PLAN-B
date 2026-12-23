"use client";

import "./draw.css";
import { useEffect, useState } from "react";

type CurrentDraw = {
  round: string;
  status: "scheduled" | "completed" | string;
  scheduledAt: string;
  releasedAt?: string;
  releaseVersion?: number;
  mainNumbers?: number[];
  specialNumber?: number;
};

const API = process.env.NEXT_PUBLIC_PLAN_B_API_URL || "http://localhost:4000";

export default function DrawCenterPage() {
  const [draw, setDraw] = useState<CurrentDraw | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const response = await fetch(API + "/api/draws/next", { cache: "no-store" });
        if (!response.ok) throw new Error("正式开奖资料暂时无法读取");
        const value = await response.json() as CurrentDraw | null;
        if (active) {
          setDraw(value);
          setError("");
        }
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : "正式开奖资料暂时无法读取");
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 15000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  const released = draw?.status === "completed" &&
    Array.isArray(draw.mainNumbers) && draw.mainNumbers.length === 6 &&
    Number.isInteger(draw.specialNumber);

  return (
    <main className="draw-page">
      <div className="draw-topbar">
        <a className="brand" href="/"><span className="brand-mark">台</span><span>台湾六合彩</span></a>
        <a className="draw-back" href="/">返回首页 ↗</a>
      </div>
      <section className="draw-hero">
        <p className="eyebrow">OFFICIAL DRAW CENTER · GMT+8</p>
        <h1>正式开奖中心</h1>
        <p>此页面只读取 PLAN B API 已验证的开奖期数及正式发布版本，不在浏览器生成或猜测开奖号码。</p>
        <span className="demo-warning">{loading ? "正在读取正式开奖状态" : error ? error : released ? "正式结果已发布" : draw ? "等待预定开奖时间" : "目前没有可显示的开奖期数"}</span>
      </section>

      <section className="draw-machine" aria-label="正式开奖状态">
        <div className="machine-header">
          <span>台湾六合彩 · OFFICIAL RELEASE</span>
          <span>{draw ? "ROUND " + draw.round : "NO ACTIVE ROUND"}</span>
        </div>
        <div className="rolling-display">
          <span className="rolling-label">{released ? "正式开奖结果" : "开奖状态"}</span>
          <div className="rolling-number">{released ? "V" + (draw?.releaseVersion ?? 1) : loading ? "…" : "—"}</div>
          <span className="rolling-caption">{released ? "不可变发布版本" : draw ? "尚未读取到已发布的号码" : "等待后台安排正式期数"}</span>
        </div>
        <div className="machine-controls">
          <p>{draw ? "开奖时间（GMT+8）： " + new Date(draw.scheduledAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false }) : "正式期数将在 OWNER 完成签名加密排程后显示。"}</p>
          {released && draw?.releasedAt && <p>实际发布时刻：{new Date(draw.releasedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false })}</p>}
        </div>
      </section>

      <section className="result-section">
        <div className="result-heading"><div><p className="eyebrow">OFFICIAL RELEASE</p><h2>平码</h2></div><span>正式发布数据 · 01 — 06</span></div>
        <div className="number-grid">
          {Array.from({ length: 6 }, (_, index) => {
            const number = released ? draw!.mainNumbers![index] : null;
            return <article className={number !== null ? "number-card number-visible" : "number-card"} key={index}>
              <span className="slot-label">平码 {String(index + 1).padStart(2, "0")}</span>
              <div className="number-orb">{number === null ? "—" : String(number).padStart(2, "0")}</div>
              <span className="waiting-label">{number === null ? "等待正式发布" : "已核对正式版本"}</span>
            </article>;
          })}
        </div>
      </section>

      <section className="special-section">
        <div className="result-heading"><div><p className="eyebrow">FINAL NUMBER</p><h2>特码</h2></div><span>与六个平码属于同一正式版本</span></div>
        <article className={released ? "special-card special-visible" : "special-card"}>
          <div className="special-seal">特</div>
          <div className="special-result">
            <span className="slot-label">特码</span>
            <strong className="special-number">{released ? String(draw!.specialNumber).padStart(2, "0") : "?"}</strong>
            <span className="waiting-label">{released ? "已核对正式版本 V" + (draw?.releaseVersion ?? 1) : "等待正式发布"}</span>
          </div>
        </article>
      </section>

      <section className="draw-note">
        <h3>正式数据与版本说明</h3>
        <p>首页、历史开奖记录、用户注单结算及 OWNER 管理页均以同一期数的正式发布版本为依据。更正版本必须通过 OWNER 签名、原因记录及 PostgreSQL 更正流程；旧版本保留，不允许前端自行替换。</p>
        <p>若正式发布记录缺失或版本指针无法核对，本页面会显示错误或等待状态，不会生成演示号码冒充正式结果。</p>
      </section>
      <footer><a className="brand" href="/"><span className="brand-mark">台</span><span>台湾六合彩</span></a><p>正式结果以服务器验证的不可变发布记录为准。</p></footer>
    </main>
  );
}
