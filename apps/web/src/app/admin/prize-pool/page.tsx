"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import AdminLogoutButton from "../admin-logout-button";

type Snapshot = { id: string; pool_date: string; amount: string; currency_code: string; source_type: string; source_note: string; created_at: string };
type Mode = "manual" | "wallet";
type LiveResult = { snapshot: Snapshot | null; verifiedOnChain: boolean; walletAddress?: string; message?: string };

export default function PrizePoolAdminPage() {
  const [date, setDate] = useState(() => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" }));
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState("USDT");
  const [note, setNote] = useState("");
  const [history, setHistory] = useState<Snapshot[]>([]);
  const [mode, setMode] = useState<Mode>("manual");
  const [walletAddress, setWalletAddress] = useState("");
  const [live, setLive] = useState<LiveResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function api(path: string, init?: RequestInit) {
    const response = await fetch(path, {
      ...init, credentials: "same-origin", cache: "no-store",
      headers: { Accept: "application/json", ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers },
    });
    const data = await response.json().catch(() => ({})) as Record<string, any>;
    if (!response.ok) throw new Error(data.message || data.error || "獎池 API 請求失敗");
    return data;
  }

  async function load() {
    const data = await api("/api/v1/admin/prize-pool");
    setHistory((data.snapshots ?? []) as Snapshot[]);
    setMode(data.config?.mode === "wallet" ? "wallet" : "manual");
    setWalletAddress(String(data.config?.walletAddress ?? ""));
  }

  useEffect(() => {
    let active = true;
    api("/api/v1/admin/prize-pool").then(data => {
      if (!active) return;
      setHistory((data.snapshots ?? []) as Snapshot[]);
      setMode(data.config?.mode === "wallet" ? "wallet" : "manual");
      setWalletAddress(String(data.config?.walletAddress ?? ""));
    }).catch(reason => {
      if (active) setError(reason instanceof Error ? reason.message : "讀取獎池設定失敗");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function saveMode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setMessage(""); setLive(null);
    try {
      const data = await api("/api/v1/admin/prize-pool", {
        method: "PUT", body: JSON.stringify({ mode, walletAddress }),
      });
      setMode(data.config.mode);
      setWalletAddress(data.config.walletAddress);
      setMessage(mode === "wallet" ? "已切換為 BNB 測試網錢包即時讀取；人工公布已停用。" : "已切換為人工公布模式；錢包即時讀取已停用。");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "保存模式失敗"); }
    finally { setBusy(false); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setMessage("");
    try {
      await api("/api/v1/admin/prize-pool", {
        method: "POST",
        body: JSON.stringify({ poolDate: date, amount, currencyCode: currency, sourceNote: note }),
      });
      setMessage("已新增獎池公布快照。公開首頁將顯示今日最新一筆，歷史紀錄保留。");
      setAmount(""); setNote(""); await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "公布失敗"); }
    finally { setBusy(false); }
  }

  async function refreshLive() {
    try {
      const data = await api("/api/v1/prize-pool/current");
      setLive(data as LiveResult);
      setError(data.message ? String(data.message) : "");
    } catch (reason) {
      setLive(null);
      setError(reason instanceof Error ? reason.message : "無法讀取錢包即時餘額");
    }
  }

  useEffect(() => {
    if (mode !== "wallet" || !/^0x[a-fA-F0-9]{40}$/.test(walletAddress)) { setLive(null); return; }
    void refreshLive();
    const timer = window.setInterval(() => { void refreshLive(); }, 15000);
    return () => window.clearInterval(timer);
  }, [mode, walletAddress]);

  return <main className="admin-shell"><div className="admin-backdrop" />
    <header className="admin-topbar"><Link href="/" className="admin-brand"><span className="admin-brand-mark">L</span><span>Luckychain<small>OPERATIONS CONSOLE</small></span></Link><div className="admin-top-meta">PRIZE POOL DISCLOSURE <span className="admin-preview-tag">SOURCE MODE</span></div><AdminLogoutButton /></header>
    <section className="admin-intro"><div className="admin-eyebrow">CONTROL ROOM / TRANSPARENCY</div><h1>獎池資訊管理</h1><p>兩種來源只能啟用其中一種：人工公布獎池，或讀取指定錢包的鏈上即時餘額。切換後，公開首頁只顯示目前啟用的來源。</p></section>

    <section className="admin-dashboard-panel">
      <div className="admin-dashboard-head"><div><span className="admin-card-kicker">SOURCE MODE SWITCH</span><h2>獎池資料來源</h2></div><span className="admin-status-chip">{mode === "wallet" ? "錢包即時模式" : "人工公布模式"}</span></div>
      {loading ? <div className="admin-dashboard-message">正在讀取獎池設定…</div> : <form className="admin-inline-form" onSubmit={saveMode}>
        <div className="admin-form-grid">
          <label className="wide">選擇模式
            <select value={mode} onChange={event => setMode(event.target.value as Mode)}>
              <option value="manual">人工公布獎池（手動輸入金額）</option>
              <option value="wallet">錢包即時讀取（BNB 測試網）</option>
            </select>
          </label>
          {mode === "wallet" && <label className="wide">獎池錢包地址<input value={walletAddress} onChange={event => setWalletAddress(event.target.value.trim())} placeholder="0x..." required pattern="0x[a-fA-F0-9]{40}" /></label>}
        </div>
        {mode === "wallet" && <p className="admin-dashboard-note">系統目前讀取 BNB 測試網（Chain ID 97）的原生 tBNB 餘額，每 15 秒自動更新。這是鏈上地址餘額，不代表 USDT/USDC 代幣餘額。</p>}
        <button className="admin-action-button" type="submit" disabled={busy || loading || (mode === "wallet" && !/^0x[a-fA-F0-9]{40}$/.test(walletAddress))}>{busy ? "保存中…" : "保存並啟用此模式"}</button>
      </form>}
      {mode === "wallet" && live?.snapshot && <div className="admin-dashboard-message admin-form-message" role="status"><b>鏈上即時餘額：{Number(live.snapshot.amount).toLocaleString("en-US", { maximumFractionDigits: 8 })} {live.snapshot.currency_code}</b><p>{live.snapshot.source_note}</p><small>最後讀取：{new Date(live.snapshot.created_at).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false })} · 每 15 秒更新</small></div>}
    </section>

    {mode === "manual" && <section className="admin-dashboard-panel"><div className="admin-dashboard-head"><div><span className="admin-card-kicker">PUBLISH POOL SNAPSHOT</span><h2>人工公布獎池</h2></div><Link className="admin-back-link" href="/admin/dashboard">返回營運總覽 ↗</Link></div>
      <form className="admin-inline-form" onSubmit={submit}>
        <div className="admin-form-grid">
          <label>公布日期（台北時間）<input type="date" required value={date} onChange={event => setDate(event.target.value)} /></label>
          <label>獎池金額<input required inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} placeholder="例如 25000.00" /></label>
          <label>計價幣別<select value={currency} onChange={event => setCurrency(event.target.value)}><option>USDT</option><option>USDC</option><option>BNB</option></select></label>
          <label className="wide">來源及備註<input required maxLength={500} value={note} onChange={event => setNote(event.target.value)} placeholder="例如：營運方公布的本期獎池估算，資料截至…" /></label>
        </div>
        <p className="admin-dashboard-note">人工公布只代表管理員發布的資訊，不代表鏈上合約餘額或已託管資產。啟用此模式後，錢包地址即時讀取不會同時顯示。</p>
        <button className="admin-action-button" type="submit" disabled={busy || !amount.trim() || !note.trim()}>{busy ? "提交中…" : "新增並公布獎池快照"}</button>
      </form>
      <div className="admin-dashboard-head"><div><span className="admin-card-kicker">APPEND-ONLY HISTORY</span><h2>歷次公布紀錄</h2></div></div>
      {history.length === 0 ? <p className="admin-dashboard-note">目前尚無獎池公布紀錄。</p> : <div className="admin-round-list">{history.map(item => <article className="admin-round-item" key={item.id}><div className="admin-round-copy"><b>{item.pool_date} · {Number(item.amount).toLocaleString("en-US", { maximumFractionDigits: 8 })} {item.currency_code}</b><small>{item.source_note}</small><small>{new Date(item.created_at).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false })} · 管理員人工公布</small></div></article>)}</div>}
    </section>}

    <section className="admin-dashboard-panel"><div className="admin-card-kicker">API CONNECTION</div><h2>獎池資料 API</h2><p className="admin-dashboard-note">管理 API：<code>/api/v1/admin/prize-pool</code>（讀取設定、切換模式、人工公布）。公開 API：<code>/api/v1/prize-pool/current</code>（首頁讀取目前啟用來源）。</p></section>
    {error && <div className="admin-dashboard-message admin-form-error" role="alert">{error}</div>}
    {message && <div className="admin-dashboard-message admin-form-message" role="status">{message}</div>}
    <footer className="admin-footer"><span>Luckychain · ADMIN CONSOLE</span><Link href="/admin/dashboard">營運總覽</Link><span>人工公布與錢包即時讀取互斥</span></footer>
  </main>;
}
