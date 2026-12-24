"use client";

import "../login/admin.css";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import AdminLogoutButton from "../admin-logout-button";

type OwnerStatus = {
  configured: boolean;
  ownerEmail: string;
  verified: boolean;
  isCurrentOwner: boolean;
  canClaim: boolean;
  replacementEnabled: boolean;
  emailDeliveryConfigured: boolean;
};

export default function AdminOwnerPage() {
  const [status, setStatus] = useState<OwnerStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    const response = await fetch("/api/v1/admin/owner/status", {
      credentials: "include", cache: "no-store",
      headers: { Accept: "application/json" },
    });
    const data = await response.json().catch(() => ({})) as OwnerStatus & { message?: string | string[] };
    if (!response.ok) throw new Error(Array.isArray(data.message) ? data.message.join("；") : data.message || "無法讀取 Owner 狀態");
    setStatus(data);
  }, []);

  useEffect(() => {
    let alive = true;
    load().catch((reason: unknown) => {
      if (alive) setError(reason instanceof Error ? reason.message : "無法連線");
    }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [load]);

  async function claimMailbox() {
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/v1/admin/owner/claim", {
        method: "POST", credentials: "include", cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const data = await response.json().catch(() => ({})) as { message?: string | string[]; expiresInMinutes?: number };
      if (!response.ok) throw new Error(Array.isArray(data.message) ? data.message.join("；") : data.message || "無法寄送 Owner 驗證信");
      setNotice("Owner 郵箱驗證信已送出。請前往指定郵箱開啟連結完成驗證（連結 30 分鐘內有效）。");
      await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "寄送驗證信失敗"); }
    finally { setBusy(false); }
  }

  async function requestRecovery() {
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/v1/admin/owner/recovery/request", {
        method: "POST", credentials: "include", cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const data = await response.json().catch(() => ({})) as { message?: string | string[] };
      if (!response.ok) throw new Error(Array.isArray(data.message) ? data.message.join("；") : data.message || "無法送出恢復請求");
      setNotice("若 Owner 帳號已完成郵箱驗證，密碼恢復連結將寄送至指定郵箱。連結 15 分鐘有效；完成重設後，原 Session 會撤銷，MFA 仍然有效。");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "恢復請求失敗"); }
    finally { setBusy(false); }
  }

  return (
    <main className="admin-shell">
      <div className="admin-backdrop" />
      <header className="admin-topbar">
        <Link href="/" className="admin-brand"><span className="admin-brand-mark">L</span><span>Luckychain<small>OPERATIONS CONSOLE</small></span></Link>
        <div className="admin-top-meta">OWNER CONTROL <span className="admin-preview-tag">ROOT AUTHORITY</span></div>
        <AdminLogoutButton />
      </header>
      <section className="admin-intro">
        <div className="admin-eyebrow">CONTROL ROOM / ROOT IDENTITY</div>
        <h1>最高權限持有人</h1>
        <p>唯一 Owner 郵箱、身份驗證、緊急密碼恢復與管理員升權核准。</p>
      </section>
      <section className="admin-dashboard-panel">
        <div className="admin-dashboard-head"><div><span className="admin-card-kicker">SINGLE OWNER IDENTITY</span><h2>Owner 郵箱</h2></div><span className="admin-status-chip">{status?.verified ? "已驗證" : "待驗證"}</span></div>
        {loading && <div className="admin-dashboard-message">正在讀取 Owner 狀態…</div>}
        {status && <>
          <div className="admin-user-stats"><span>指定郵箱：{status.ownerEmail}</span><span>身份狀態：{status.verified ? "已完成郵箱驗證" : "尚未完成驗證"}</span><span>目前帳號：{status.isCurrentOwner ? "唯一 Owner" : status.canClaim ? "Bootstrap 管理員" : "非 Owner 帳號"}</span><span>更換 Owner：{status.replacementEnabled ? "已啟用" : "預設停用"}</span></div>
          {status.canClaim && !status.verified && <>{!status.emailDeliveryConfigured && <div className="admin-dashboard-message admin-form-error" role="alert">郵件服務尚未配置，暫時無法寄送驗證信。請在 Render API 服務設定以下環境變數後重新部署：RESEND_API_KEY（Resend API 金鑰）及 ADMIN_EMAIL_FROM（已在 Resend 驗證的寄件地址）。設定完成前，寄送按鈕會停用，避免點按後沒有結果。</div>}<button className="admin-action-button" type="button" disabled={busy || !status.emailDeliveryConfigured} onClick={() => void claimMailbox()}>{busy ? "處理中…" : "寄送 Owner 郵箱驗證信"}</button></>}
          {status.isCurrentOwner && <div className="admin-form-message">你已完成唯一 Owner 郵箱驗證。一般管理員無法更改此身份，也不能自行授予最高管理權限。</div>}
          {!status.isCurrentOwner && !status.canClaim && <div className="admin-dashboard-message">目前登入帳號不是待認領的 Bootstrap 帳號，也不是已驗證 Owner。此頁不提供更換 Owner 的入口。</div>}
        </>}
      </section>
      <section className="admin-dashboard-panel">
        <div className="admin-dashboard-head"><div><span className="admin-card-kicker">EMERGENCY RECOVERY</span><h2>Owner 密碼緊急恢復</h2></div></div>
        <p>系統會寄送 15 分鐘有效的一次性密碼重設連結。完成後會撤銷所有既有登入 Session，但不會停用或重設 MFA。</p>
        <button className="admin-action-button" type="button" disabled={busy || !status?.verified} onClick={() => void requestRecovery()}>{busy ? "處理中…" : "寄送 Owner 密碼恢復連結"}</button>
      </section>
      {status?.isCurrentOwner && <section className="admin-dashboard-panel">
        <div className="admin-dashboard-head"><div><span className="admin-card-kicker">GOVERNANCE</span><h2>管理員治理</h2></div></div>
        <p>只有 Owner 可以建立管理員、管理一般角色，以及發起 system_admin 升權申請。</p>
        <Link className="admin-action-button" href="/admin/users">前往管理員與權限 ↗</Link>
        <div className="admin-quick-link-grid">
          <Link href="/admin/draws"><b>Owner 完整開獎輸入與發布</b><span>輸入六個平码與一個特码的離線加密 manifest；Owner + MFA 驗證後送入 SoftHSM 21:00 GMT+8 排程 ↗</span></Link>
          <Link href="/admin/owner/manual-special"><b>Owner 人工特碼備援</b><span>僅供特碼緊急備援；不取代完整七號碼正式開獎流程 ↗</span></Link>
          <Link href="/admin/special-fallback/signer"><b>唯一 PGP 簽名者</b><span>註冊、輪替及緊急恢復唯一簽名公鑰 ↗</span></Link>
          <Link href="/admin/owner/special-fallback"><b>特碼緊急自動備援</b><span>由唯一 Owner 管理啟用狀態與 Worker 健康情況 ↗</span></Link>
        </div>
      </section>}
      {error && <div className="admin-dashboard-message admin-form-error" role="alert">{error}</div>}
      {notice && <div className="admin-dashboard-message admin-form-message" role="status">{notice}</div>}
      <footer className="admin-footer"><span>TAIWAN LOTTO · OWNER CONSOLE</span><Link href="/admin/dashboard">返回營運總覽 ↗</Link><span>Owner 更換目前停用</span></footer>
    </main>
  );
}
