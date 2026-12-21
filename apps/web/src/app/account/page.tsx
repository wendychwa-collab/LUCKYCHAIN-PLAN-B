"use client";

import { useEffect, useState } from "react";
import { useAppKit, useAppKitAccount, useDisconnect } from "@reown/appkit/react";
import { useChainId, useSignMessage, useSwitchChain } from "wagmi";
import "./account.css";

const BSC_TESTNET_CHAIN_ID = 97;
const API = "/api/v1/wallet-auth";
const PROFILE_AVATARS = ["🐼","🦊","🐰","🐻","🐱","🐨","🦉","🐸","🦋","🐢","🦁","🐯","🐵","🐧","🐙","🦄","🐲","🐳","🦖","🐝","🌿","🍀","🌸","🌻","🪴","🌵","🍄","⭐","🌙","🔥"];
type Profile = { username: string; avatar: string };
type AuthMe = { authenticated: boolean; wallet: string; username: string | null; avatar: string; csrfToken: string | null };
function shortAddress(address: string) { return `${address.slice(0, 7)}…${address.slice(-5)}`; }

export default function AccountPage() {
  const { open } = useAppKit();
  const { address, isConnected } = useAppKitAccount();
  const { disconnect } = useDisconnect();
  const { signMessageAsync, isPending: isSigning } = useSignMessage();
  const chainId = useChainId();
  const { switchChainAsync, isPending: isSwitching } = useSwitchChain();
  const [notice, setNotice] = useState("連接錢包後，請簽署一次登入訊息以驗證錢包所有權。");
  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [csrfToken, setCsrfToken] = useState("");
  const [profile, setProfile] = useState<Profile>({ username: "", avatar: "🌱" });
  const [usernameDraft, setUsernameDraft] = useState("");
  const [profileNotice, setProfileNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [connectionMenuOpen, setConnectionMenuOpen] = useState(false);
  const onBscTestnet = chainId === BSC_TESTNET_CHAIN_ID;

  async function loadSession(wallet?: string) {
    const response = await fetch(`${API}/me`, { credentials: "same-origin", cache: "no-store" });
    if (!response.ok) { setAuthenticated(false); setCsrfToken(""); return false; }
    const data = await response.json() as AuthMe;
    if (!wallet || data.wallet?.toLowerCase() !== wallet.toLowerCase()) {
      setAuthenticated(false); setCsrfToken(""); return false;
    }
    setAuthenticated(true);
    setCsrfToken(data.csrfToken || "");
    const next = { username: data.username || "", avatar: data.avatar || "🌱" };
    setProfile(next); setUsernameDraft(next.username);
    window.dispatchEvent(new Event("luckychain:wallet-session"));
    return true;
  }

  useEffect(() => {
    let active = true;
    if (!address || !isConnected) {
      setAuthenticated(false); setCsrfToken(""); setProfile({ username: "", avatar: "🌱" }); setUsernameDraft("");
      return;
    }
    fetch(`${API}/me`, { credentials: "same-origin", cache: "no-store" })
      .then(async response => response.ok ? response.json() as Promise<AuthMe> : null)
      .then(data => {
        if (!active) return;
        if (data?.wallet?.toLowerCase() === address.toLowerCase()) {
          setAuthenticated(true); setCsrfToken(data.csrfToken || "");
          const next = { username: data.username || "", avatar: data.avatar || "🌱" };
          setProfile(next); setUsernameDraft(next.username);
        } else { setAuthenticated(false); setCsrfToken(""); }
      }).catch(() => { if (active) { setAuthenticated(false); setCsrfToken(""); } });
    return () => { active = false; };
  }, [address, isConnected]);

  async function signIn() {
    if (!address || !isConnected) { setNotice("請先連接錢包。"); return; }
    if (chainId !== BSC_TESTNET_CHAIN_ID) { setNotice("請先切換至 BNB Smart Chain 測試網（Chain ID 97）。"); return; }
    setBusy(true);
    try {
      setNotice("正在向後端取得一次性登入挑戰…");
      const challengeResponse = await fetch(`${API}/nonce`, {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address, chainId }),
      });
      if (!challengeResponse.ok) throw new Error((await challengeResponse.json().catch(() => ({}))).message || "無法取得登入挑戰");
      const challenge = await challengeResponse.json() as { message: string; nonce: string };
      setNotice("請在錢包中確認簽名。這不是交易，不會轉移資產。");
      const signature = await signMessageAsync({ message: challenge.message });
      const verifyResponse = await fetch(`${API}/verify`, {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address, nonce: challenge.nonce, message: challenge.message, signature }),
      });
      if (!verifyResponse.ok) throw new Error((await verifyResponse.json().catch(() => ({}))).message || "簽名驗證失敗");
      const ok = await loadSession(address);
      if (!ok) throw new Error("登入完成後未能讀取有效 session，請重新嘗試。");
      setNotice("錢包簽名驗證成功，已建立安全登入 session。");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "簽名登入未完成。");
    } finally { setBusy(false); }
  }

  async function saveProfile() {
    const username = usernameDraft.trim();
    if (username.length < 2 || username.length > 20) { setProfileNotice("Username 需為 2 至 20 個字元。"); return; }
    if (!authenticated || !csrfToken) { setProfileNotice("請先完成錢包簽名登入。"); return; }
    setBusy(true);
    try {
      const response = await fetch(`${API}/profile`, {
        method: "PATCH", credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
        body: JSON.stringify({ username, avatar: profile.avatar }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).message || "個人資料儲存失敗");
      const data = await response.json();
      const next = { username: data.profile.username, avatar: data.profile.avatar };
      setProfile(next); setUsernameDraft(next.username);
      window.dispatchEvent(new Event("luckychain:wallet-session"));
      setProfileNotice("個人資料已儲存至伺服器資料庫。");
    } catch (error) { setProfileNotice(error instanceof Error ? error.message : "儲存失敗，請稍後再試。"); }
    finally { setBusy(false); }
  }

  async function logout() {
    if (!csrfToken) return;
    setIsDisconnecting(true);
    try {
      await fetch(`${API}/logout`, { method: "POST", credentials: "same-origin", headers: { "X-CSRF-Token": csrfToken } });
      setAuthenticated(false); setCsrfToken(""); setNotice("已安全登出。");
      window.dispatchEvent(new Event("luckychain:wallet-session"));
    } catch { setNotice("登出請求未完成，請重試。"); }
    finally { setIsDisconnecting(false); }
  }

  async function disconnectWallet() {
    if (authenticated) await logout();
    setIsDisconnecting(true);
    try { await disconnect(); setNotice("錢包已中斷連接。"); }
    catch { setNotice("未能中斷連接，請在錢包應用的已連接網站設定中檢查。"); }
    finally { setIsDisconnecting(false); }
  }
  async function switchToBnbTestnet() {
    try { await switchChainAsync({ chainId: BSC_TESTNET_CHAIN_ID }); setNotice("已切換至 BNB Smart Chain 測試網。"); }
    catch (error) { setNotice(error instanceof Error ? error.message : "網絡切換未完成，請在錢包內確認。"); }
  }

  return (
    <main className="wallet-account">
      <header className="wallet-header">
        <a href="/" className="wallet-brand"><span>台</span> 台灣六合彩</a>
        <nav className="wallet-main-nav"><a href="/">首頁</a><a href="/play">參與中心</a><a href="/results">歷史開獎</a><a href="/nft">NFT 兌換專場</a></nav>
        <div className="wallet-connection-center">
          <button type="button" className="wallet-connection-toggle" aria-expanded={connectionMenuOpen} onClick={()=>setConnectionMenuOpen(value=>!value)}>
            連接中心 <span aria-hidden="true">{connectionMenuOpen ? "▲" : "▼"}</span>
          </button>
          {connectionMenuOpen && <div className="wallet-connection-menu" role="group" aria-label="Reown 錢包連接中心">
            <strong>{isConnected ? "錢包已連接" : "選擇錢包連接方式"}</strong>
            <p>{isConnected ? shortAddress(address || "") : "可使用瀏覽器錢包、WalletConnect QR 或支援的手機錢包。"}</p>
            <button type="button" onClick={()=>{setConnectionMenuOpen(false);void open({view:"Connect",namespace:"eip155"});}}>
              {isConnected ? "管理／切換錢包" : "Reown · 選擇錢包"}
            </button>
            <small>點選後才會開啟 Reown 錢包選擇器，不會在進入會員中心時自動彈出。</small>
          </div>}
        </div>
      </header>
      <section className="wallet-wrap">
        <div className="wallet-heading"><span className="wallet-kicker">WALLET-FIRST ACCOUNT</span><h1>用戶中心</h1><p className="wallet-intro">錢包是你的平台身份。連接錢包後，簽署一次性訊息即可登入，不需要電郵或密碼。</p></div>
        <section className="wallet-panel wallet-connect-panel">
          <div className="wallet-panel-heading"><div><span className="wallet-kicker">WALLET CONNECTION</span><h2>錢包連接與簽名登入</h2></div><span className={authenticated ? "wallet-status is-connected" : "wallet-status"}><i />{authenticated ? "已驗證登入" : isConnected ? "錢包已連接／未驗證" : "未連接"}</span></div>
          {isConnected && address ? <div className="wallet-connected"><div className="wallet-address-mark">{profile.avatar}</div><div className="wallet-address-copy"><strong>{shortAddress(address)}</strong><span>{authenticated ? "後端簽名驗證已完成" : "尚未建立登入 session"}</span></div><button type="button" className="wallet-secondary-button" onClick={()=>setConnectionMenuOpen(true)}>切換錢包</button><button type="button" className="wallet-secondary-button wallet-disconnect" onClick={disconnectWallet} disabled={isDisconnecting}>{isDisconnecting ? "處理中…" : "中斷連接"}</button></div> : <div className="wallet-connect-prompt"><div className="wallet-connect-symbol">◈</div><div className="wallet-connect-copy"><strong>連接你的錢包</strong><span>支援 MetaMask、TokenPocket 及其他 WalletConnect 錢包</span></div><button type="button" className="wallet-primary-button" onClick={()=>setConnectionMenuOpen(true)}>開啟連接中心</button></div>}
          {isConnected && !authenticated && <div className="wallet-profile-actions"><button type="button" className="wallet-primary-button" onClick={signIn} disabled={busy || isSigning || !onBscTestnet}>{busy || isSigning ? "驗證中…" : "簽名登入"}</button><span className="wallet-notice">請確認錢包網絡為 BNB Smart Chain 測試網。</span></div>}
          {authenticated && <div className="wallet-profile-actions"><span className="wallet-status is-connected">後端 session 有效</span><button type="button" className="wallet-secondary-button" onClick={logout} disabled={isDisconnecting}>安全登出</button></div>}
          <p className="wallet-notice" role="status">{notice}</p>
        </section>
        {authenticated && <section className="wallet-panel wallet-profile-panel">
          <div className="wallet-panel-heading"><div><span className="wallet-kicker">DATABASE-BACKED PROFILE</span><h2>個人名稱與頭像</h2></div><span className="wallet-status is-connected">已登入</span></div>
          <p className="wallet-intro">個人資料由伺服器資料庫保存；在其他裝置使用同一錢包完成簽名登入後，也會載入相同資料。</p>
          <label className="wallet-profile-label" htmlFor="wallet-username">Username（2–20 個字元）</label>
          <input id="wallet-username" className="wallet-profile-input" value={usernameDraft} maxLength={20} onChange={event=>setUsernameDraft(event.target.value)} />
          <span className="wallet-profile-label">選擇你的頭像</span>
          <div className="wallet-avatar-picker">{PROFILE_AVATARS.map(avatar=><button type="button" key={avatar} aria-label={`選擇頭像 ${avatar}`} aria-pressed={profile.avatar===avatar} className={profile.avatar===avatar?"selected":""} onClick={()=>setProfile(current=>({...current,avatar}))}>{avatar}</button>)}</div>
          <div className="wallet-profile-actions"><button type="button" className="wallet-primary-button" onClick={saveProfile} disabled={busy}>{busy ? "儲存中…" : "儲存個人資料"}</button><span className="wallet-notice" role="status">{profileNotice}</span></div>
        </section>}
        <section className="wallet-panel wallet-network-panel"><div><span className="wallet-kicker">NETWORK</span><h2>目前網絡</h2><p>{onBscTestnet ? "BNB Smart Chain 測試網已就緒。" : "目前錢包不在指定 BNB Chain 測試網。"}</p></div><div className="wallet-network-action"><span className={onBscTestnet ? "network-chip network-ready" : "network-chip"}><i />{onBscTestnet ? "BNB Chain · 97" : `Chain ID · ${chainId}`}</span><button type="button" className="wallet-secondary-button" onClick={switchToBnbTestnet} disabled={!isConnected || onBscTestnet || isSwitching}>{isSwitching ? "切換中…" : onBscTestnet ? "測試網已選取" : "切換至 BNB Chain 測試網"}</button></div></section>

        <div className="wallet-security-note"><span>◇</span><p><strong>安全提示</strong> 平台不會要求你的助記詞、私鑰或轉帳授權。簽名登入不會發起區塊鏈交易或轉移資產。</p></div>
      </section>
      <footer className="wallet-footer"><span>© 台灣六合彩</span><a href="/">返回首頁</a></footer>
    </main>
  );
}
