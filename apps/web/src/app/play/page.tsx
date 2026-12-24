"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useAppKit } from "@reown/appkit/react";
import { useAccount, useSendTransaction } from "wagmi";
import Link from "next/link";
import WalletIdentity from "../wallet-identity";
import { getNumberInfo } from "../number-calendar";
import type { ElementName } from "../number-calendar";
import "./play.css";

const range = Array.from({ length: 49 }, (_, i) => i + 1);
type PrizePool = { poolDate: string; snapshot: null | { amount: string; currency_code: string; created_at: string; source_note: string }; verifiedOnChain: boolean };
type PaymentConfig = { chainId: number; currency: "tBNB"; unitPriceWei: string; paymentAddress: string };
type TicketGroup = { mainNumbers: number[]; specialNumber: number };
type PaymentQuote = { quoteId: string; wallet: string; chainId: number; paymentAddress: string; unitPriceWei: string; totalAmountWei: string; ticketCount: number; expiresAt: number };
type Ticket = { ticketId: string; mainNumbers: number[]; specialNumber: number; payment: { txHash: string; amountWei: string; chainId: number }; createdAt: string; status: string };
const elementClass: Record<ElementName,string> = { 木:"wood",火:"fire",土:"earth",金:"metal",水:"water" };

export default function PlayPage() {
  const [mainNumbers, setMainNumbers] = useState<number[]>([]);
  const [specialNumber, setSpecialNumber] = useState<number | null>(null);
  const [ticketGroups, setTicketGroups] = useState<TicketGroup[]>([]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [pool, setPool] = useState<PrizePool | null>(null);
  const [paymentConfig, setPaymentConfig] = useState<PaymentConfig | null>(null);
  const [paymentConfigError, setPaymentConfigError] = useState("");
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [ticketHistoryTotal, setTicketHistoryTotal] = useState(0);
  const [ticketHistoryCursor, setTicketHistoryCursor] = useState<string | null>(null);
  const [ticketHistoryPage, setTicketHistoryPage] = useState(0);
  const [ticketHistoryLoading, setTicketHistoryLoading] = useState(false);
  const [ticketHistoryAutoRotate, setTicketHistoryAutoRotate] = useState(false);
  const { address: connectedAddress, chainId, isConnected } = useAccount();
  const { open: openWalletConnect } = useAppKit();
  const [continueToPaymentAfterConnect, setContinueToPaymentAfterConnect] = useState(false);
  const { sendTransactionAsync } = useSendTransaction();
  const [busy, setBusy] = useState(false);
  const [calendarDate, setCalendarDate] = useState(() => new Date());
  const sortedMain = useMemo(() => [...mainNumbers].sort((a, b) => a - b), [mainNumbers]);

  function goToWalletPayment() {
    document.getElementById("wallet-payment-panel")?.scrollIntoView({ behavior: "smooth", block: "center" });
    window.setTimeout(() => document.getElementById("wallet-payment-action")?.focus(), 350);
  }

  function confirmSelectedNumbers() {
    setError("");
    setNotice("");
    if (mainNumbers.length !== 6 || specialNumber === null) {
      setError("請先完整選擇六個平码及一個特码，才能繼續。");
      return;
    }
    if (!isConnected || !connectedAddress) {
      setContinueToPaymentAfterConnect(true);
      setNotice("七個號碼已確認，請先連接錢包。連接成功後將自動前往付款區。");
      void openWalletConnect({ view: "Connect", namespace: "eip155" });
      return;
    }
    setContinueToPaymentAfterConnect(false);
    setNotice(chainId === 97
      ? "七個號碼已確認，請在付款區確認金額並提交付款。"
      : "錢包已連接。請在付款區切換至 BNB Testnet（Chain ID 97）後再付款。");
    goToWalletPayment();
  }

  useEffect(() => {
    if (!continueToPaymentAfterConnect || !isConnected || !connectedAddress) return;
    setContinueToPaymentAfterConnect(false);
    setNotice(chainId === 97
      ? "錢包連接成功，請確認付款金額後提交。"
      : "錢包連接成功，請切換至 BNB Testnet（Chain ID 97）後付款。");
    goToWalletPayment();
  }, [continueToPaymentAfterConnect, isConnected, connectedAddress, chainId]);

  useEffect(() => {
    const calendarTimer = window.setInterval(() => setCalendarDate(new Date()), 15_000);
    return () => window.clearInterval(calendarTimer);
  }, []);

  const reloadPaymentConfig = useCallback(async () => {
    setPaymentConfigError("");
    try {
      const response = await fetch("/api/v1/testnet/payments/config", { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || `付款服務暫時無法連線（HTTP ${response.status}），請稍後重試。`);
      const data = payload as PaymentConfig;
      if (data.chainId !== 97 || data.currency !== "tBNB" || !/^0x[a-fA-F0-9]{40}$/.test(data.paymentAddress) || !/^[0-9]+$/.test(data.unitPriceWei)) {
        throw new Error("測試網付款設定不完整或無效，已停止付款。");
      }
      setPaymentConfig(data);
      setPaymentConfigError("");
      return true;
    } catch (reason) {
      setPaymentConfig(null);
      setPaymentConfigError(reason instanceof Error ? reason.message : "無法讀取測試網付款設定");
      return false;
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/v1/prize-pool/current", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(data => { if (active && data) setPool(data); }).catch(() => {});
    void reloadPaymentConfig();
    return () => { active = false; };
  }, [reloadPaymentConfig]);

  useEffect(() => {
    if (!isConnected || !connectedAddress) {
      setTickets([]);
      setTicketHistoryTotal(0);
      setTicketHistoryCursor(null);
      setTicketHistoryPage(0);
      setTicketHistoryAutoRotate(false);
      return;
    }
    let active = true;
    fetch("/api/v1/testnet/tickets?wallet=" + encodeURIComponent(connectedAddress) + "&limit=6", { cache: "no-store" })
      .then(async response => { if (!response.ok) throw new Error("無法讀取投注紀錄"); return response.json() as Promise<{tickets: Ticket[]; totalCount: number; nextCursor: string | null}>; })
      .then(data => {
        if (!active) return;
        setTickets(data.tickets || []);
        setTicketHistoryTotal(data.totalCount || 0);
        setTicketHistoryCursor(data.nextCursor || null);
        setTicketHistoryPage(0);
      })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "投注紀錄讀取失敗"); });
    return () => { active = false; };
  }, [isConnected, connectedAddress]);

  const advanceTicketHistory = useCallback(async () => {
    const loadedPages = Math.ceil(tickets.length / 6);
    if (ticketHistoryPage + 1 < loadedPages) {
      setTicketHistoryPage(page => page + 1);
      return;
    }
    if (!ticketHistoryCursor || ticketHistoryLoading || !connectedAddress) return;
    setTicketHistoryLoading(true);
    try {
      const query = new URLSearchParams({ wallet: connectedAddress, limit: "6", cursor: ticketHistoryCursor });
      const response = await fetch("/api/v1/testnet/tickets?" + query.toString(), { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "無法載入下一組投注紀錄");
      setTickets(current => [...current, ...(data.tickets || [])]);
      setTicketHistoryCursor(data.nextCursor || null);
      setTicketHistoryTotal(data.totalCount || ticketHistoryTotal);
      setTicketHistoryPage(page => page + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "下一組投注紀錄載入失敗");
    } finally {
      setTicketHistoryLoading(false);
    }
  }, [tickets.length, ticketHistoryPage, ticketHistoryCursor, ticketHistoryLoading, connectedAddress, ticketHistoryTotal]);

  useEffect(() => {
    if (!ticketHistoryAutoRotate || tickets.length <= 6 && !ticketHistoryCursor) return;
    const timer = window.setInterval(() => { void advanceTicketHistory(); }, 6000);
    return () => window.clearInterval(timer);
  }, [ticketHistoryAutoRotate, tickets.length, ticketHistoryCursor, advanceTicketHistory]);

  function renderNumberBall(number: number, mode: "main" | "special") {
    const info = getNumberInfo(number, calendarDate);
    const isMain = mainNumbers.includes(number);
    const isSpecial = specialNumber === number;
    const selected = mode === "main" ? isMain : isSpecial;
    const disabled = mode === "main"
      ? isSpecial || (!isMain && mainNumbers.length >= 6)
      : isMain;
    return <button key={number}
      type="button"
      className={`${isMain ? "picked" : ""} ${isSpecial ? "special-picked" : ""} element-${elementClass[info.element]}`}
      disabled={disabled}
      onClick={() => mode === "main" ? toggleMainNumber(number) : toggleSpecialNumber(number)}
      aria-pressed={selected}
      aria-label={`${number}號`}
      title={`${number}號`}>
      <span className="ball-number">{String(number).padStart(2,"0")}</span>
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
    setNotice("已產生六個平码及一個不同的特码。");
  }

  function addSelectedGroup() {
    setError(""); setNotice("");
    if (mainNumbers.length !== 6 || specialNumber === null) {
      setError("請先完整選擇六個平码及一個不同的特码，再加入訂單。");
      return;
    }
    if (ticketGroups.length >= 20) {
      setError("每筆訂單最多 20 組。");
      return;
    }
    setTicketGroups(current => [...current, { mainNumbers: [...sortedMain], specialNumber }]);
    setMainNumbers([]);
    setSpecialNumber(null);
    setNotice("已加入一組多組投注。可繼續選碼，最多 20 組後一次付款。");
  }

  async function submitGameWager() {
    setError(""); setNotice("");
    if (!isConnected || !connectedAddress) { setError("請先連接錢包。"); return; }
    if (chainId !== 97) { setError("安全限制：只接受 BNB Testnet（Chain ID 97）。請切換至測試網。"); return; }
    if (!paymentConfig || paymentConfig.chainId !== 97 || !/^0x[a-fA-F0-9]{40}$/.test(paymentConfig.paymentAddress)) { setError("測試網收款設定無效，已停止付款。"); return; }
    if (ticketGroups.length < 1 || ticketGroups.length > 20) { setError("請先將至少一組完整注單加入訂單（最多 20 組）。"); return; }
    setBusy(true);
    try {
      const quoteResponse = await fetch("/api/v1/testnet/payments/quote", {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chainId: 97, wallet: connectedAddress, tickets: ticketGroups })
      });
      const quotePayload = await quoteResponse.json().catch(() => ({}));
      if (!quoteResponse.ok) throw new Error(quotePayload.error || "付款前訂單預檢未通過，尚未發起任何鏈上付款。");
      const quote = quotePayload as PaymentQuote;
      if (!quote.quoteId || quote.wallet?.toLowerCase() !== connectedAddress.toLowerCase() ||
          quote.chainId !== 97 || quote.paymentAddress?.toLowerCase() !== paymentConfig.paymentAddress.toLowerCase() ||
          quote.unitPriceWei !== paymentConfig.unitPriceWei || quote.ticketCount !== ticketGroups.length ||
          BigInt(quote.totalAmountWei || "0") !== BigInt(paymentConfig.unitPriceWei) * BigInt(ticketGroups.length) ||
          !Number.isFinite(quote.expiresAt) || quote.expiresAt <= Date.now()) {
        throw new Error("伺服器訂單報價與目前錢包/付款設定不一致，已停止付款。");
      }
      setNotice("訂單預檢通過：" + quote.ticketCount + " 組；總額 " + (Number(quote.totalAmountWei) / 1e18).toFixed(6) + " tBNB。請在錢包確認付款。");
      const txHash = await sendTransactionAsync({ to: quote.paymentAddress as any, value: BigInt(quote.totalAmountWei), chainId: 97 });
      let response: Response | null = null;
      let payload: any = {};
      for (let attempt = 0; attempt < 15; attempt += 1) {
        response = await fetch("/api/v1/testnet/payments/verify", {
          method: "POST", credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chainId: 97, txHash, wallet: connectedAddress, quoteId: quote.quoteId })
        });
        payload = await response.json().catch(() => ({}));
        const retryable = response.status === 409 &&
          /not yet visible|at least one block confirmation/i.test(String(payload.error || ""));
        if (!retryable || attempt === 14) break;
        setNotice("交易已送出，正在等待 BNB Testnet 確認（" + (attempt + 1) + "/15）…");
        await new Promise(resolve => window.setTimeout(resolve, 2000));
      }
      if (!response?.ok) throw new Error((payload.error || "鏈上付款驗證未完成") + "；請保留交易哈希，勿重複付款。交易：" + txHash);
      const createdTickets = Array.isArray(payload.tickets) ? payload.tickets as Ticket[] : [];
      if (createdTickets.length !== ticketGroups.length) throw new Error("鏈上付款已驗證，但伺服器回傳的正式注單數量與多組投注數量不一致；請保留交易哈希，勿重複付款。交易：" + txHash);
      setTickets(old => [...createdTickets, ...old.filter(ticket => !createdTickets.some(created => created.ticketId === ticket.ticketId))]);
      setTicketHistoryTotal(total => total + createdTickets.length);
      setTicketGroups([]);
      setNotice("付款已驗證，" + createdTickets.length + " 組注單已建立。總額：" + quote.ticketCount + " × 0.0001 tBNB。交易：" + txHash);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "測試網付款未完成"); }
    finally { setBusy(false); }
  }

  return <main className="play-page">
    <header className="play-header">
      <a className="portal-brand" href="/"><span className="portal-logo">L</span><span>Luckychain<small>DAILY DRAW · PUBLIC RECORD</small></span></a>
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
          <div className="number-zones-grid">
            <section className="number-zone single-picker main-zone">
              <div className="number-zone-heading">
                <div><b>平码区</b><small>选择六个不同号码</small></div>
                <strong>{mainNumbers.length} / 6</strong>
              </div>
              <div className="number-picker">{range.map(number => renderNumberBall(number, "main"))}</div>
              <p className="picker-selection-summary"><span>已选平码：<b>{sortedMain.length ? sortedMain.map(n=>String(n).padStart(2,"0")).join(" · ") : "—"}</b></span></p>
            </section>
            <section className="number-zone single-picker special-zone">
              <div className="number-zone-heading">
                <div><b>特码区</b><small>选择一个与平码不同的号码</small></div>
                <strong>{specialNumber === null ? "0 / 1" : "1 / 1"}</strong>
              </div>
              <div className="number-picker">{range.map(number => renderNumberBall(number, "special"))}</div>
              <p className="picker-selection-summary"><span>已选特码：<b>{specialNumber === null ? "—" : String(specialNumber).padStart(2,"0")}</b></span></p>
            </section>
          </div>
          <div className="zodiac-legend"><span className="element-wood">木</span><span className="element-fire">火</span><span className="element-earth">土</span><span className="element-metal">金</span><span className="element-water">水</span><small>天干五行、生肖及颜色均以每年立春作为换码界线。</small></div>
          <div className="picker-actions"><button onClick={()=>{setMainNumbers([]);setSpecialNumber(null);setNotice("");setError("");}}>清空本組</button><button onClick={quickPick}>快捷選擇七個號碼</button><button type="button" onClick={addSelectedGroup} disabled={ticketGroups.length>=20}>加入多組投注（{ticketGroups.length}/20）</button><button type="button" onClick={confirmSelectedNumbers}>確認本組號碼</button></div>
          {error && <p className="picker-error" role="alert">{error}</p>}
          {notice && <p className="picker-notice" role="status">{notice}</p>}
        </section>
        <aside className="ticket-panel" id="wallet-payment-panel">
          <span className="portal-overline">GAME TICKET</span><h2>注單預覽</h2>
          <p>平码（六個）</p><div className="ticket-balls">{Array.from({length:6},(_,i)=><span key={i} className={sortedMain[i]?"filled":""}>{sortedMain[i]?String(sortedMain[i]).padStart(2,"0"):"—"}</span>)}</div>
          <div className="ticket-row ticket-special-row"><span>已選特码</span><b className="ticket-special">{specialNumber===null?"尚未選擇":String(specialNumber).padStart(2,"0")}</b></div>
          <div className="ticket-row"><span>每組七球價格</span><b>0.0001 tBNB</b></div>
          <div className="ticket-row"><span>已加入訂單</span><b>{ticketGroups.length} / 20 組</b></div>
          <div className="ticket-row"><span>預估總額</span><b>{(ticketGroups.length * 0.0001).toFixed(4)} tBNB</b></div>
          {ticketGroups.length > 0 && <section className="ticket-history"><div className="ticket-history-heading"><h3>待付款多組投注</h3><span>{ticketGroups.length} 組</span></div>{ticketGroups.map((group,index)=><article key={index}><b><span className="ticket-history-main">{group.mainNumbers.map(n=>String(n).padStart(2,"0")).join(" · ")}</span><span className="ticket-history-special">特码 {String(group.specialNumber).padStart(2,"0")}</span></b><button type="button" onClick={()=>setTicketGroups(current=>current.filter((_,i)=>i!==index))} disabled={busy}>移除</button></article>)}</section>}
          <div className="ticket-row"><span>目前網絡</span><b>{chainId === 97 ? "BNB Testnet ✓" : "非測試網，禁止付款"}</b></div>
          <button id="wallet-payment-action" className="ticket-submit" disabled={busy || !isConnected || !connectedAddress || !paymentConfig || chainId!==97 || ticketGroups.length===0} onClick={()=>void submitGameWager()}>{busy?"等待鏈上確認…":"預檢多組投注並支付 " + (ticketGroups.length * 0.0001).toFixed(4) + " tBNB"}</button>
          {!paymentConfig && <div className="picker-error" role="alert">{paymentConfigError || "正在讀取 BNB Testnet 付款設定…"}<button type="button" onClick={()=>void reloadPaymentConfig()} disabled={busy}>重新讀取付款設定</button></div>}
          {paymentConfig && <p className="picker-notice" role="status">BNB Testnet 付款設定已載入；付款前仍須通過伺服器訂單預檢。</p>}
          {!isConnected && <Link className="ticket-login-link" href="/account">連接錢包 ↗</Link>}
          <small>僅供 BNB Testnet 技術測試。每組完整七球收取 0.0001 tBNB；付款前會由伺服器鎖定期數、規則及總額報價，報價有效期 5 分鐘。請勿使用 BNB 主網或真實資金。</small>
          {isConnected && <section className="ticket-history">
            <div className="ticket-history-heading"><h3>我的投注号码</h3><span>共 {ticketHistoryTotal} 组</span></div>
            {tickets.length === 0 ? <p>尚無已驗證付款的注單。</p> : <>
              <div className="ticket-history-page-meta">顯示第 {ticketHistoryPage * 6 + 1}–{Math.min((ticketHistoryPage + 1) * 6, ticketHistoryTotal)} 組 / 共 {ticketHistoryTotal} 組</div>
              {tickets.slice(ticketHistoryPage * 6, ticketHistoryPage * 6 + 6).map(ticket => <article key={ticket.ticketId}><b><span className="ticket-history-main">{ticket.mainNumbers.map(n=>String(n).padStart(2,"0")).join(" · ")}</span><span className="ticket-history-special">特码 {String(ticket.specialNumber).padStart(2,"0")}</span></b></article>)}
              <div className="ticket-history-controls">
                <button type="button" onClick={() => setTicketHistoryPage(page => Math.max(0, page - 1))} disabled={ticketHistoryPage === 0}>上一組</button>
                <button type="button" onClick={() => void advanceTicketHistory()} disabled={ticketHistoryLoading || (!ticketHistoryCursor && ticketHistoryPage + 1 >= Math.ceil(tickets.length / 6))}>{ticketHistoryLoading ? "載入中…" : "下一組"}</button>
                <button type="button" onClick={() => setTicketHistoryAutoRotate(value => !value)} disabled={ticketHistoryTotal <= 6}>{ticketHistoryAutoRotate ? "停止輪播" : "自動輪播"}</button>
              </div>
            </>}
          </section>}
        </aside>
      </div>
      <section className="play-rules"><h2>玩法與公平性說明</h2><div><p><b>號碼範圍</b> 01–49；選擇六個不同平码，再選一個不同的特码。</p><p><b>正式隨機機制</b> 正式開獎規劃使用鏈上 VRF；快速選號僅供玩家自行挑選號碼，正式開獎結果以鏈上 VRF 為準。</p><p><b>獎池資訊</b> 今日獎池以平台公布快照展示，未標示鏈上驗證前不代表鏈上合約資產餘額。</p><p><b>測試網價格</b> 每組完整七球為 0.0001 tBNB；只接受 Chain ID 97，主網及其他網絡一律拒絕。</p></div></section>
    </section>
  </main>;
}
