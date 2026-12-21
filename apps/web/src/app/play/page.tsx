"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import WalletIdentity from "../wallet-identity";
import { animalGlyph, getNumberInfo } from "../number-calendar";
import type { ElementName } from "../number-calendar";
import "./play.css";

const range = Array.from({ length: 49 }, (_, i) => i + 1);
type PrizePool = { poolDate: string; snapshot: null | { amount: string; currency_code: string; created_at: string; source_note: string }; verifiedOnChain: boolean };
type WalletMe = { authenticated: boolean; wallet: string; username?: string | null; avatar?: string; csrfToken: string | null };
type GameBalance = { balance: string; initialGrant: string; granted: boolean };
type SelectionMode = "main" | "special";
const elementClass: Record<ElementName,string> = { 木:"wood",火:"fire",土:"earth",金:"metal",水:"water" };

export default function PlayPage() {
  const [mainNumbers, setMainNumbers] = useState<number[]>([]);
  const [specialNumber, setSpecialNumber] = useState<number | null>(null);
  const [selectionMode, setSelectionMode] = useState<SelectionMode>("main");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [pool, setPool] = useState<PrizePool | null>(null);
  const [csrfToken, setCsrfToken] = useState("");
  const [wallet, setWallet] = useState("");
  const [profile, setProfile] = useState<{ username: string | null; avatar: string } | null>(null);
  const [gameBalance, setGameBalance] = useState("0");
  const [stake, setStake] = useState(25);
  const [busy, setBusy] = useState(false);
  const [calendarDate, setCalendarDate] = useState(() => new Date());
  const sortedMain = useMemo(() => [...mainNumbers].sort((a, b) => a - b), [mainNumbers]);

  useEffect(() => {
    const calendarTimer = window.setInterval(() => setCalendarDate(new Date()), 15_000);
    return () => window.clearInterval(calendarTimer);
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/v1/prize-pool/current", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(data => { if (active && data) setPool(data); }).catch(() => {});
    fetch("/api/v1/wallet-auth/me", { credentials: "same-origin", cache: "no-store" }).then(async r => r.ok ? r.json() as Promise<WalletMe> : null).then(async me => {
      if (!active || !me?.authenticated) { if (active) { setWallet(""); setProfile(null); } return; }
      setWallet(me.wallet); setProfile({ username: me.username ?? null, avatar: me.avatar || "🌱" }); setCsrfToken(me.csrfToken || "");
      const response = await fetch("/api/v1/wallet-auth/game-points", { credentials: "same-origin", cache: "no-store" });
      if (!response.ok) throw new Error("無法讀取遊戲積分");
      const points = await response.json() as GameBalance;
      if (active) setGameBalance(points.balance);
    }).catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "遊戲積分讀取失敗"); });
    return () => { active = false; };
  }, []);

  function renderNumberBall(number: number) {
    const info = getNumberInfo(number, calendarDate);
    const isMain = mainNumbers.includes(number);
    const isSpecial = specialNumber === number;
    const selected = selectionMode === "main" ? isMain : isSpecial;
    const disabled = selectionMode === "main"
      ? isSpecial || (!isMain && mainNumbers.length >= 6)
      : isMain;
    return <button key={number}
      type="button"
      className={`${isMain ? "picked" : ""} ${isSpecial ? "special-picked" : ""} element-${elementClass[info.element]}`}
      disabled={disabled}
      onClick={() => selectionMode === "main" ? toggleMainNumber(number) : toggleSpecialNumber(number)}
      aria-pressed={selected}
      aria-label={`${number}號，${info.stemBranch}，五行${info.element}，${info.animal}`}
      title={`${number} · ${info.stemBranch} · ${info.animal} · ${info.element}行`}>
      <span className="ball-number">{String(number).padStart(2,"0")}</span>
      <span className="ball-ganzhi">{info.stemBranch}</span>
      <span className="ball-animal">{animalGlyph[info.animal]}</span>
    </button>;
  }

  function toggleMainNumber(number: number) {
    setError(""); setNotice("");
    if (number === specialNumber) return;
    if (mainNumbers.includes(number)) {
      setMainNumbers(old => old.filter(n => n !== number));
      return;
    }
    if (mainNumbers.length >= 6) return;
    const next = [...mainNumbers, number];
    setMainNumbers(next);
    if (next.length === 6) setSelectionMode("special");
  }

  function toggleSpecialNumber(number: number) {
    setError(""); setNotice("");
    if (mainNumbers.includes(number)) return;
    setSpecialNumber(old => old === number ? null : number);
  }

  function quickPick() {
    const nums = [...range];
    for (let i = nums.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [nums[i], nums[j]] = [nums[j], nums[i]]; }
    setMainNumbers(nums.slice(0, 6).sort((a, b) => a - b));
    setSpecialNumber(nums[6]);
    setSelectionMode("special");
    setNotice("已產生六個平码及一個不同的特码。");
  }

  async function submitGameWager() {
    setError(""); setNotice("");
    if (!wallet || !csrfToken) { setError("請先到用戶中心連接錢包並完成簽名登入。"); return; }
    if (mainNumbers.length !== 6 || specialNumber === null) { setError("請完成六個平码及一個特码的選擇。"); return; }
    if (!Number.isInteger(stake) || stake < 1 || stake > 1000) { setError("投注紀錄額度必須為 1 至 1,000 積分。"); return; }
    if (BigInt(gameBalance) < BigInt(stake)) { setError("遊戲積分不足，請確認目前餘額。"); return; }
    setBusy(true);
    try {
      const response = await fetch("/api/v1/wallet-auth/game-wagers", {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
        body: JSON.stringify({ mainNumbers: sortedMain, specialNumber, stakePoints: stake, idempotencyKey: crypto.randomUUID() }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || "投注紀錄未完成");
      setGameBalance(payload.balance);
      setNotice("投注紀錄已建立（" + payload.ticketId + "），扣除 " + stake + " 積分。這些為 BNB 測試網遊戲積分，不具現金價值。");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "投注紀錄未完成"); }
    finally { setBusy(false); }
  }

  return <main className="play-page">
    <header className="play-header">
      <a className="portal-brand" href="/"><span className="portal-logo">鏈</span><span>區塊鏈六合彩<small>每日開獎 · 公開紀錄</small></span></a>
      <nav><a href="/">首頁</a><a className="on" href="/play">參與中心</a><a href="/draw">開獎體驗</a><a href="/results">歷史開獎</a><a href="/account">用戶中心</a></nav>
      <WalletIdentity compact />
    </header>
    <section className="play-wrap">
      <div className="play-heading"><div><span className="portal-overline">ROUND 001 · BNB TESTNET</span><h1>參與中心</h1><p>先選六個平码，再切換選取一個特码。每個號碼的干支、生肖及五行依當年立春統一換碼。</p></div><div className="play-heading-side">{profile && <div className="play-user-chip"><span>{profile.avatar}</span><div><strong>{profile.username || "LuckyChain 用戶"}</strong><small>{wallet.slice(0,6)}…{wallet.slice(-4)}</small></div></div>}<span className="play-status">BNB 測試網</span></div></div>
      <section className="play-pool-banner">
        <div><span className="portal-overline">TODAY'S PRIZE POOL</span><h2>今日獎池</h2><small>{pool?.snapshot ? pool.snapshot.source_note : "今日獎池尚未公布"}</small></div>
        <strong>{pool?.snapshot ? Number(pool.snapshot.amount).toLocaleString("en-US",{maximumFractionDigits:8}) + " " + pool.snapshot.currency_code : "—"}</strong>
        <small className="pool-proof">{pool?.snapshot ? "更新於 " + new Date(pool.snapshot.created_at).toLocaleString("zh-TW",{timeZone:"Asia/Taipei",hour12:false}) : "等待管理員公布"} · 管理員公布快照，非鏈上餘額證明</small>
      </section>
      <div className="round-banner"><div><span>目前模式</span><b>BNB 測試網</b><small>僅使用遊戲積分，不涉及金錢</small></div><div><span>遊戲積分餘額</span><b>{Number(gameBalance).toLocaleString("en-US")}</b><small>{wallet ? "錢包已驗證" : "請先登入用戶中心"}</small></div><div><span>本次投注紀錄</span><b>{stake} 積分</b><small>每注扣除遊戲積分</small></div></div>
      <div className="play-layout">
        <section className="picker-panel">
          <div className="picker-title"><div><span className="portal-overline">NUMBER SELECTION</span><h2>選碼區</h2></div><span>{mainNumbers.length} / 6 平码 · {specialNumber === null ? "特码未選" : "特码已選"}</span></div>
          <div className="selection-mode-switch" role="tablist" aria-label="選碼模式">
            <button type="button" role="tab" aria-selected={selectionMode === "main"} className={selectionMode === "main" ? "selected" : ""} onClick={()=>setSelectionMode("main")}>平码選取 <b>{mainNumbers.length}/6</b></button>
            <button type="button" role="tab" aria-selected={selectionMode === "special"} className={selectionMode === "special" ? "selected special-tab" : "special-tab"} onClick={()=>setSelectionMode("special")}>特码選取 <b>{specialNumber === null ? "0/1" : "1/1"}</b></button>
          </div>
          <div className={selectionMode === "main" ? "number-zone single-picker main-zone" : "number-zone single-picker special-zone"}>
            <div className="number-zone-heading">
              <div><b>{selectionMode === "main" ? "平码区" : "特码区"}</b><small>{selectionMode === "main" ? "選擇六個不同號碼；已選六碼會自動切換至特码" : "選擇一個不同於六個平码的號碼"}</small></div>
              <strong>{selectionMode === "main" ? mainNumbers.length + " / 6" : (specialNumber === null ? "0 / 1" : "1 / 1")}</strong>
            </div>
            <div className="number-picker">{range.map(renderNumberBall)}</div>
            <p className="picker-selection-summary"><span>已選平码：<b>{sortedMain.length ? sortedMain.map(n=>String(n).padStart(2,"0")).join(" · ") : "—"}</b></span><span>特码：<b>{specialNumber === null ? "—" : String(specialNumber).padStart(2,"0")}</b></span></p>
          </div>
          <div className="zodiac-legend"><span className="element-wood">木</span><span className="element-fire">火</span><span className="element-earth">土</span><span className="element-metal">金</span><span className="element-water">水</span><small>天干五行、生肖及颜色均以每年立春作为换码界线。</small></div>
          <div className="picker-actions"><button onClick={()=>{setMainNumbers([]);setSpecialNumber(null);setSelectionMode("main");setNotice("");setError("");}}>清空全部</button><button onClick={quickPick}>快捷選擇七個號碼</button><button onClick={()=>{if(mainNumbers.length===6 && specialNumber!==null) setNotice("七個號碼已完整，請在右側確認投注紀錄。"); else setError("必須完整選擇六個平码和一個特码。");}}>確認七個號碼</button></div>
          {error && <p className="picker-error" role="alert">{error}</p>}
          {notice && <p className="picker-notice" role="status">{notice}</p>}
        </section>
        <aside className="ticket-panel">
          <span className="portal-overline">GAME TICKET</span><h2>注單預覽</h2>
          <p>平码（六個）</p><div className="ticket-balls">{Array.from({length:6},(_,i)=><span key={i} className={sortedMain[i]?"filled":""}>{sortedMain[i]?String(sortedMain[i]).padStart(2,"0"):"—"}</span>)}</div>
          <div className="ticket-row ticket-special-row"><span>已選特码</span><b className="ticket-special">{specialNumber===null?"尚未選擇":String(specialNumber).padStart(2,"0")}</b></div>
          <div className="ticket-row"><span>遊戲積分餘額</span><b>{Number(gameBalance).toLocaleString("en-US")}</b></div>
          <label className="stake-label">本次扣除積分 <input type="number" min={1} max={1000} value={stake} onChange={e=>setStake(Number(e.target.value))}/></label>
          <button className="ticket-submit" disabled={busy || !wallet || mainNumbers.length!==6 || specialNumber===null || Number(gameBalance)<stake} onClick={()=>void submitGameWager()}>{busy?"處理中…":"提交投注紀錄"}</button>
          {!wallet && <Link className="ticket-login-link" href="/account">連接錢包並登入 ↗</Link>}
          <small>此頁只供投注紀錄流程；積分不可轉讓、不可兌換、不可提現，不代表正式投注或派彩。</small>
        </aside>
      </div>
      <section className="play-rules"><h2>玩法與公平性說明</h2><div><p><b>號碼範圍</b> 01–49；選擇六個不同平码，再選一個不同的特码。</p><p><b>正式隨機機制</b> 正式開獎規劃使用鏈上 VRF；快速選號僅供玩家自行挑選號碼，正式開獎結果以鏈上 VRF 為準。</p><p><b>獎池資訊</b> 今日獎池以平台公布快照展示，未標示鏈上驗證前不代表鏈上合約資產餘額。</p><p><b>遊戲積分</b> 使用 BNB 測試網遊戲點數，不可轉讓、兌換或提現。</p></div></section>
    </section>
  </main>;
}
