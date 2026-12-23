"use client";
import { useEffect, useMemo, useState } from "react";
import { useAccount, useSendTransaction } from "wagmi";
import Link from "next/link";
import WalletIdentity from "../wallet-identity";
import { animalGlyph, getNumberInfo } from "../number-calendar";
import type { ElementName } from "../number-calendar";
import "./play.css";

const range = Array.from({ length: 49 }, (_, i) => i + 1);
type PrizePool = { poolDate: string; snapshot: null | { amount: string; currency_code: string; created_at: string; source_note: string }; verifiedOnChain: boolean };
type PaymentConfig = { chainId: number; currency: "tBNB"; unitPriceWei: string; paymentAddress: string };\ntype Ticket = { ticketId: string; mainNumbers: number[]; specialNumber: number; payment: { txHash: string; amountWei: string; chainId: number }; createdAt: string; status: string };
type SelectionMode = "main" | "special";
const elementClass: Record<ElementName,string> = { 木:"wood",火:"fire",土:"earth",金:"metal",水:"water" };

export default function PlayPage() {
  const [mainNumbers, setMainNumbers] = useState<number[]>([]);
  const [specialNumber, setSpecialNumber] = useState<number | null>(null);
  const [selectionMode, setSelectionMode] = useState<SelectionMode>("main");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [pool, setPool] = useState<PrizePool | null>(null);
  const [paymentConfig, setPaymentConfig] = useState<PaymentConfig | null>(null);\n  const [tickets, setTickets] = useState<Ticket[]>([]);
  const { address: connectedAddress, chainId, isConnected } = useAccount();
  const { sendTransactionAsync } = useSendTransaction();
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
    fetch("/api/v1/testnet/payments/config", { cache: "no-store" }).then(async r => { if (!r.ok) throw new Error("測試網收款設定尚未完成，暫時不能付款"); return r.json() as Promise<PaymentConfig>; }).then(data => { if (active && data.chainId === 97 && data.currency === "tBNB") setPaymentConfig(data); }).catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "無法讀取測試網付款設定"); });
    return () => { active = false; };
  }, []);

  useEffect(() => {\n    if (!isConnected || !connectedAddress) { setTickets([]); return; }\n    let active = true;\n    fetch("/api/v1/testnet/tickets?wallet=" + encodeURIComponent(connectedAddress), { cache: "no-store" })\n      .then(async response => { if (!response.ok) throw new Error("無法讀取投注紀錄"); return response.json() as Promise<{tickets: Ticket[]}>; })\n      .then(data => { if (active) setTickets(data.tickets || []); })\n      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "投注紀錄讀取失敗"); });\n    return () => { active = false; };\n  }, [isConnected, connectedAddress]);\n\n  function renderNumberBall(number: number) {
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
    if (!isConnected || !connectedAddress) { setError("請先連接錢包。"); return; }
    if (chainId !== 97) { setError("安全限制：只接受 BNB Testnet（Chain ID 97）。請切換至測試網，主網及其他網絡一律拒絕。"); return; }
    if (!paymentConfig || paymentConfig.chainId !== 97 || !/^0x[a-fA-F0-9]{40}$/.test(paymentConfig.paymentAddress)) { setError("測試網收款設定無效，已停止付款。"); return; }
    if (mainNumbers.length !== 6 || specialNumber === null) { setError("請完成六個平码及一個特码的選擇。"); return; }
    setBusy(true);
    try {
      const txHash = await sendTransactionAsync({ to: paymentConfig.paymentAddress as any, value: BigInt(paymentConfig.unitPriceWei), chainId: 97 });
      const response = await fetch("/api/v1/testnet/payments/verify", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chainId: 97, txHash, wallet: connectedAddress, mainNumbers: sortedMain, specialNumber }) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "鏈上付款驗證未完成；請保留交易哈希並聯絡管理員，勿重複付款。交易：" + txHash);
      setTickets(old => [payload as Ticket, ...old.filter(ticket => ticket.ticketId !== payload.ticketId)]);\n      setNotice("測試網付款已驗證，注單 " + payload.ticketId + " 已建立並保存。金額：0.0001 tBNB。交易：" + txHash);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "測試網付款未完成"); }
    finally { setBusy(false); }
  }

  return <main className="play-page">
    <header className="play-header">
      <a className="portal-brand" href="/"><span className="portal-logo">鏈</span><span>區塊鏈六合彩<small>每日開獎 · 公開紀錄</small></span></a>
      <nav><a href="/">首頁</a><a className="on" href="/play">參與中心</a><a href="/draw">開獎體驗</a><a href="/results">歷史開獎</a><a href="/account">用戶中心</a></nav>
      <WalletIdentity compact />
    </header>
    <section className="play-wrap">
      <div className="play-heading"><div><span className="portal-overline">ROUND 001 · BNB TESTNET</span><h1>參與中心</h1><p>先選六個平码，再切換選取一個特码。每個號碼的干支、生肖及五行依當年立春統一換碼。</p></div><div className="play-heading-side">{isConnected && connectedAddress && <div className="play-user-chip"><span>◈</span><div><strong>已連接錢包</strong><small>{connectedAddress.slice(0,6)}…{connectedAddress.slice(-4)}</small></div></div>}<span className="play-status">BNB 測試網</span></div></div>
      <section className="play-pool-banner">
        <div><span className="portal-overline">TODAY'S PRIZE POOL</span><h2>今日獎池</h2><small>{pool?.snapshot ? pool.snapshot.source_note : "今日獎池尚未公布"}</small></div>
        <strong>{pool?.snapshot ? Number(pool.snapshot.amount).toLocaleString("en-US",{maximumFractionDigits:8}) + " " + pool.snapshot.currency_code : "—"}</strong>
        <small className="pool-proof">{pool?.snapshot ? "更新於 " + new Date(pool.snapshot.created_at).toLocaleString("zh-TW",{timeZone:"Asia/Taipei",hour12:false}) : "等待管理員公布"} · 管理員公布快照，非鏈上餘額證明</small>
      </section>
      <div className="round-banner"><div><span>目前模式</span><b>BNB 測試網</b><small>僅限 BNB Testnet；禁止主網及真實資金</small></div><div><span>每組七球價格</span><b>0.0001 tBNB</b><small>每完整一注固定價格</small></div><div><span>付款網絡</span><b>BNB Testnet</b><small>Chain ID 97 only</small></div></div>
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
          <div className="ticket-row"><span>每組七球價格</span><b>0.0001 tBNB</b></div>
          <div className="ticket-row"><span>目前網絡</span><b>{chainId === 97 ? "BNB Testnet ✓" : "非測試網，禁止付款"}</b></div>
          <button className="ticket-submit" disabled={busy || !isConnected || !connectedAddress || !paymentConfig || chainId!==97 || mainNumbers.length!==6 || specialNumber===null} onClick={()=>void submitGameWager()}>{busy?"等待鏈上確認…":"支付 0.0001 tBNB 並建立注單"}</button>
          {!isConnected && <Link className="ticket-login-link" href="/account">連接錢包 ↗</Link>}
          <small>僅供 BNB Testnet 技術測試。每組完整七球收取 0.0001 tBNB；測試幣無真實價值。請勿使用 BNB 主網或真實資金。</small>\n          {isConnected && <section className="ticket-history"><h3>我的投注紀錄（{tickets.length}）</h3>{tickets.length === 0 ? <p>尚無已驗證付款的注單。</p> : tickets.map(ticket => <article key={ticket.ticketId}><b>{ticket.mainNumbers.map(n=>String(n).padStart(2,"0")).join(" · ")}　特码 {String(ticket.specialNumber).padStart(2,"0")}</b><small>{ticket.ticketId} · {new Date(ticket.createdAt).toLocaleString("zh-CN")}</small><small>已驗證付款 · 0.0001 tBNB · {ticket.payment.txHash.slice(0,10)}…</small></article>)}</section>}
        </aside>
      </div>
      <section className="play-rules"><h2>玩法與公平性說明</h2><div><p><b>號碼範圍</b> 01–49；選擇六個不同平码，再選一個不同的特码。</p><p><b>正式隨機機制</b> 正式開獎規劃使用鏈上 VRF；快速選號僅供玩家自行挑選號碼，正式開獎結果以鏈上 VRF 為準。</p><p><b>獎池資訊</b> 今日獎池以平台公布快照展示，未標示鏈上驗證前不代表鏈上合約資產餘額。</p><p><b>測試網價格</b> 每組完整七球為 0.0001 tBNB；只接受 Chain ID 97，主網及其他網絡一律拒絕。</p></div></section>
    </section>
  </main>;
}
