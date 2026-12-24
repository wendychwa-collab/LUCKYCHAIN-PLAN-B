"use client";

import { useEffect, useState } from "react";
import { useAppKit, useAppKitAccount, useDisconnect } from "@reown/appkit/react";
import { useChainId, useSwitchChain } from "wagmi";
import WalletIdentity from "../wallet-identity";
import "./account.css";

const BSC_TESTNET_CHAIN_ID = 97;
const PLAN_B_API = process.env.NEXT_PUBLIC_PLAN_B_API_URL || "http://localhost:4000";
type Purchase = {
  ticketId: string;
  mainNumbers: number[];
  specialNumber: number;
  payment: { txHash: string; amountWei: string; chainId: number; wallet: string };
  createdAt: string;
  status: string;
  round?: string;
  drawScheduledAt?: string;
  settlement?: {
    prizeLevel: "FIRST" | "SECOND" | "NONE";
    matchedMainNumbers: number[];
    specialMatched: boolean;
    matchedMainCount: number;
    payoutStatus: string;
    payoutAmountAtomic?: string | null;
    payoutCurrency?: string;
    prizeRuleVersion?: number | null;
    settledAt: string;
  } | null;
};
type DrawResult = {
  round: string;
  status: string;
  mainNumbers?: number[];
  specialNumber?: number;
  releasedAt?: string;
};
type WalletSummary = {
  wallet: string;
  chainId: number;
  currency: "tBNB";
  balanceWei: string | null;
  balance: string | null;
  balanceAvailable: boolean;
  purchaseCount: number;
  purchases: Purchase[];
  nextCursor?: string | null;
  pageSize?: number;
};
function shortAddress(address: string) { return `${address.slice(0, 7)}…${address.slice(-5)}`; }

export default function AccountPage() {
  const { open } = useAppKit();
  const { address, isConnected } = useAppKitAccount();
  const { disconnect } = useDisconnect();
  const chainId = useChainId();
  const { switchChainAsync, isPending: isSwitching } = useSwitchChain();
  const [summary, setSummary] = useState<WalletSummary | null>(null);
  const [drawResults, setDrawResults] = useState<DrawResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [historyLoading, setHistoryLoading] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const onBscTestnet = chainId === BSC_TESTNET_CHAIN_ID;

  useEffect(() => {
    if (!isConnected || !address) { setSummary(null); setError(""); return; }
    let active = true;
    setLoading(true);
    setError("");
    Promise.all([
      fetch("/api/v1/testnet/wallet/summary?wallet=" + encodeURIComponent(address) + "&limit=6", { cache: "no-store" })
        .then(async response => {
          const data = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(data.error || "暫時無法讀取錢包餘額與交易紀錄");
          return data as WalletSummary;
        }),
      fetch(PLAN_B_API + "/api/draws", { cache: "no-store" })
        .then(async response => {
          if (!response.ok) throw new Error("目前無法讀取官方開獎紀錄");
          return response.json() as Promise<DrawResult[]>;
        })
    ])
      .then(([walletData, results]) => {
        if (!active) return;
        setSummary(walletData);
        setDrawResults(Array.isArray(results) ? results : []);
      })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "讀取錢包或官方開獎資料失敗"); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [address, isConnected]);

  async function loadMorePurchases() {
    if (!address || !summary?.nextCursor || historyLoading) return;
    setHistoryLoading(true);
    try {
      const query = new URLSearchParams({ wallet: address, limit: "6", cursor: summary.nextCursor });
      const response = await fetch("/api/v1/testnet/wallet/summary?" + query.toString(), { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "無法載入更多投注紀錄");
      setSummary(current => current ? {
        ...current,
        purchases: [...current.purchases, ...(data.purchases || [])],
        nextCursor: data.nextCursor ?? null
      } : current);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "更多投注紀錄載入失敗");
    } finally {
      setHistoryLoading(false);
    }
  }

  async function switchToBnbTestnet() {
    try { await switchChainAsync({ chainId: BSC_TESTNET_CHAIN_ID }); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "網絡切換未完成，請在錢包內確認。"); }
  }

  async function disconnectWallet() {
    setDisconnecting(true);
    try { await disconnect(); setSummary(null); }
    catch { setError("未能中斷連接，請在錢包應用的已連接網站設定中檢查。"); }
    finally { setDisconnecting(false); }
  }

  return (
    <main className="wallet-account">
      <header className="wallet-header">
        <a href="/" className="wallet-brand"><span>L</span> Luckychain</a>
        <nav className="wallet-main-nav"><a href="/">首頁</a><a href="/play">參與中心</a><a href="/results">歷史開獎</a><a href="/nft">NFT 兌換專場</a></nav>
        <WalletIdentity compact />
      </header>
      <section className="wallet-wrap">
        <div className="wallet-heading"><span className="wallet-kicker">WALLET DASHBOARD</span><h1>用戶中心</h1><p className="wallet-intro">連接錢包即可查看該地址的測試網餘額及全部已驗證投注交易。</p></div>

        <section className="wallet-panel wallet-connect-panel">
          <div className="wallet-panel-heading"><div><span className="wallet-kicker">WALLET IDENTITY</span><h2>錢包身份</h2></div><span className={isConnected ? "wallet-status is-connected" : "wallet-status"}><i />{isConnected ? "已連接" : "未連接"}</span></div>
          {isConnected && address ? (
            <div className="wallet-connected">
              <div className="wallet-address-mark">🌱</div>
              <div className="wallet-address-copy"><strong>{shortAddress(address)}</strong><span>{address}</span></div>
              <button type="button" className="wallet-secondary-button" onClick={()=>void open({view:"Connect",namespace:"eip155"})}>切換錢包</button>
              <button type="button" className="wallet-secondary-button wallet-disconnect" onClick={()=>void disconnectWallet()} disabled={disconnecting}>{disconnecting ? "處理中…" : "中斷連接"}</button>
            </div>
          ) : (
            <div className="wallet-connect-prompt"><div className="wallet-connect-symbol">◈</div><div className="wallet-connect-copy"><strong>連接你的錢包</strong><span>支援 MetaMask、TokenPocket 及其他 WalletConnect 錢包</span></div><button type="button" className="wallet-primary-button" onClick={()=>void open({view:"Connect",namespace:"eip155"})}>連接錢包</button></div>
          )}
        </section>

        {isConnected && address && <>
          <section className="wallet-panel wallet-balance-panel">
            <div className="wallet-panel-heading"><div><span className="wallet-kicker">ON-CHAIN WALLET BALANCE</span><h2>當前錢包餘額</h2></div><span className="network-chip network-ready"><i />BNB Testnet · 97</span></div>
            <div className="wallet-balance-main"><strong>{loading ? "讀取中…" : summary?.balanceAvailable && summary.balance ? summary.balance : "暫不可用"}</strong><span>tBNB</span></div>
            <p className="wallet-intro">這是你目前連接的外部錢包在 BNB 測試網上的鏈上餘額，與平台充值餘額完全分開。轉入或轉出 tBNB 後，會依鏈上狀態更新；測試幣沒有真實價值。</p>
            {!onBscTestnet && <button type="button" className="wallet-secondary-button" onClick={()=>void switchToBnbTestnet()} disabled={isSwitching}>{isSwitching ? "切換中…" : "切換至 BNB 測試網"}</button>}
            {error && <p className="wallet-error" role="alert">{error}</p>}
          </section>

          <section className="wallet-panel wallet-credit-panel">
            <div className="wallet-panel-heading"><div><span className="wallet-kicker">PLATFORM RECHARGE BALANCE</span><h2>當前用戶充值餘額</h2></div><span className="network-chip">平台帳戶</span></div>
            <div className="wallet-credit-main"><strong>尚未開通</strong><span>平台儲值</span></div>
            <p className="wallet-intro">這是另一個獨立於鏈上錢包的客戶平台帳戶。充值入帳後，未使用的餘額會保留在平台帳戶，供日後購買時使用，不會要求客戶把剩餘款項提幣回外部錢包。目前平台充值帳本及入帳流程尚未接通，因此此處不會虛報餘額或顯示假數字。</p>
          </section>

          <section className="wallet-panel wallet-purchases-panel">
            <div className="wallet-panel-heading"><div><span className="wallet-kicker">PURCHASE HISTORY</span><h2>投注及購買交易紀錄</h2></div><span className="wallet-status is-connected">{summary?.purchaseCount ?? summary?.purchases?.length ?? 0} 筆</span></div>
            {loading ? <p className="wallet-intro">正在讀取交易紀錄…</p> : !summary?.purchases?.length ? <p className="wallet-intro">目前沒有已驗證的投注付款紀錄。完成測試網付款後，完整注單編號、鏈路哈希及付款時間會顯示在這裡。</p> : (
              <div className="wallet-purchase-list">
                {summary.purchases.map(purchase => <article className="wallet-purchase-item" key={purchase.ticketId}>
                  {(() => {
                    const officialDraw = purchase.round ? drawResults.find(draw => draw.round === purchase.round && draw.status === "completed" && Array.isArray(draw.mainNumbers) && Number.isInteger(draw.specialNumber)) : undefined;
                    const matchedMain = purchase.settlement?.matchedMainNumbers ??
                      (officialDraw ? purchase.mainNumbers.filter(number => officialDraw.mainNumbers!.includes(number)) : []);
                    const specialMatched = purchase.settlement?.specialMatched ??
                      Boolean(officialDraw && purchase.specialNumber === officialDraw.specialNumber);
                    const prize = purchase.settlement
                      ? purchase.settlement.prizeLevel === "FIRST" ? "一等奖"
                        : purchase.settlement.prizeLevel === "SECOND" ? "二等奖" : "未中奖"
                      : officialDraw && matchedMain.length === 6 ? "一等奖"
                        : officialDraw && matchedMain.length === 5 && specialMatched ? "二等奖" : "未中奖";
                    const checked = Boolean(purchase.settlement || officialDraw);
                    return <>
                      <div className="wallet-purchase-top"><strong>投注紀錄 · {purchase.round ? "第 " + purchase.round + " 期" : "历史记录未绑定期数"}</strong><span>已驗證付款</span></div>
                      <div className="wallet-purchase-selection">
                        <p><b>平码</b> <span>{purchase.mainNumbers.map(n=><em key={n} className={checked && matchedMain.includes(n) ? "wallet-hit-number" : ""}>{String(n).padStart(2,"0")}</em>)}</span></p>
                        <p><b>特码</b> <em className={checked && specialMatched ? "wallet-hit-number" : ""}>{String(purchase.specialNumber).padStart(2,"0")}</em></p>
                      </div>
                      <div className="wallet-draw-check">
                        <span>官方开奖核对</span>
                        <strong className={!checked ? "is-pending" : prize === "未中奖" ? "is-no-prize" : "is-prize"}>{!checked ? "等待开奖 / 暂无法核对" : prize}</strong>
                      </div>
                      {officialDraw && <p className="wallet-official-result">官方第 {officialDraw.round} 期：{officialDraw.mainNumbers!.map(n=>String(n).padStart(2,"0")).join(" · ")}　特码 {String(officialDraw.specialNumber).padStart(2,"0")}</p>}
                      {purchase.settlement?.payoutStatus === "pending-prize-amount-rule" && <p className="wallet-official-result">中奖结果已由服务器核对；奖金金额规则及入账尚未启用，当前未派发奖金。</p>}
                      {purchase.settlement?.payoutStatus === "credited-testnet-ledger" && <p className="wallet-official-result">测试网奖金已记入平台账本：{purchase.settlement.payoutAmountAtomic ?? "—"} 最小单位 {purchase.settlement.payoutCurrency ?? "tBNB"}。此记录不是链上转账或提现。</p>}
                    </>;
                  })()}
                  <div className="wallet-purchase-identifiers">
                    <p><b>注單編號：</b><code>{purchase.ticketId}</code></p>
                    <p><b>鏈路哈希：</b><a href={`https://testnet.bscscan.com/tx/${purchase.payment.txHash}`} target="_blank" rel="noreferrer"><code>{purchase.payment.txHash}</code> ↗</a></p>
                  </div>
                  <div className="wallet-purchase-meta"><span>{new Date(purchase.createdAt).toLocaleString("zh-CN")}</span><strong>0.0001 tBNB</strong></div>
                </article>)}
              </div>
            )}
            {summary?.nextCursor && <button type="button" className="wallet-secondary-button" onClick={() => void loadMorePurchases()} disabled={historyLoading}>
              {historyLoading ? "載入中…" : "載入更多投注紀錄"}
            </button>}
          </section>
        </>}

        <section className="wallet-panel wallet-network-panel"><div><span className="wallet-kicker">NETWORK</span><h2>目前網絡</h2><p>{onBscTestnet ? "BNB Smart Chain 測試網已就緒。" : "目前錢包不在指定 BNB Chain 測試網。"}</p></div><div className="wallet-network-action"><span className={onBscTestnet ? "network-chip network-ready" : "network-chip"}><i />{onBscTestnet ? "BNB Chain · 97" : `Chain ID · ${chainId}`}</span><button type="button" className="wallet-secondary-button" onClick={()=>void switchToBnbTestnet()} disabled={!isConnected || onBscTestnet || isSwitching}>{isSwitching ? "切換中…" : onBscTestnet ? "測試網已選取" : "切換至 BNB Chain 測試網"}</button></div></section>

        <div className="wallet-security-note"><span>◇</span><p><strong>安全提示</strong> 本版本不要求助記詞、私鑰或簽名登入。錢包連接只用於識別公開地址、讀取鏈上餘額及查詢該地址的投注紀錄；所有付款仍須由錢包自行確認。</p></div>
      </section>
      <footer className="wallet-footer"><span>© Luckychain</span><a href="/">返回首頁</a></footer>
    </main>
  );
}
