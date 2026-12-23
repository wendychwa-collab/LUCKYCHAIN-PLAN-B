"use client";

import "../login/admin.css";
import Link from "next/link";
import { useEffect, useState } from "react";
import AdminLogoutButton from "../admin-logout-button";

type OwnerStatus = {
  ownerAdminId: string;
  isCurrentOwner: boolean;
};

export default function AdminOwnerPage() {
  const [status, setStatus] = useState<OwnerStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/v1/admin/owner/status", {
      credentials: "include",
      cache: "no-store",
      headers: { Accept: "application/json" },
    }).then(async response => {
      const data = await response.json().catch(() => ({})) as OwnerStatus & { message?: string };
      if (!response.ok) throw new Error(data.message || "Owner 身份驗證失敗，請重新登入並完成 MFA。");
      if (active) setStatus(data);
    }).catch(reason => {
      if (active) setError(reason instanceof Error ? reason.message : "無法連線至 Owner API。");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, []);

  return (
    <main className="admin-shell">
      <div className="admin-backdrop" />
      <header className="admin-topbar">
        <Link href="/" className="admin-brand"><span className="admin-brand-mark">台</span><span>台灣六合彩<small>OPERATIONS CONSOLE</small></span></Link>
        <div className="admin-top-meta">OWNER CONTROL <span className="admin-preview-tag">ROOT AUTHORITY</span></div>
        <AdminLogoutButton />
      </header>

      <section className="admin-intro">
        <div className="admin-eyebrow">CONTROL ROOM / ROOT IDENTITY</div>
        <h1>唯一最高權限 Owner</h1>
        <p>此模組只授權給資料庫中綁定的唯一 Owner 身份。一般管理員即使取得 owner 角色字串，也不能取得此權限。</p>
      </section>

      <section className="admin-dashboard-panel">
        <div className="admin-dashboard-head">
          <div><span className="admin-card-kicker">CANONICAL OWNER IDENTITY</span><h2>唯一 Owner 身份核驗</h2></div>
          <span className="admin-status-chip">{status?.isCurrentOwner ? "已核驗" : loading ? "核驗中" : "未核驗"}</span>
        </div>
        {loading && <div className="admin-dashboard-message">正在驗證唯一 Owner 與最近一次 MFA 狀態…</div>}
        {status?.isCurrentOwner && (
          <div className="admin-user-stats">
            <span>Owner ID：{status.ownerAdminId}</span>
            <span>權限來源：資料庫唯一 Owner 指針</span>
            <span>目前 Session：唯一 Owner</span>
            <span>敏感操作：需 15 分鐘內完成 MFA</span>
          </div>
        )}
        {error && <div className="admin-dashboard-message admin-form-error" role="alert">{error}</div>}
      </section>

      <section className="admin-dashboard-panel">
        <div className="admin-dashboard-head"><div><span className="admin-card-kicker">OWNER EXCLUSIVE OPERATIONS</span><h2>Owner 專屬操作中心</h2></div></div>
        <div className="admin-quick-link-grid">
          <Link href="/admin/draws"><b>手動輸入開獎號碼</b><span>輸入六個平码與一個特码，在本機加密及 PGP 簽名，再送入 SoftHSM 定時解密佇列 ↗</span></Link>
          <Link href="/admin/users"><b>管理員與權限治理</b><span>建立一般管理員、分配受限角色、停用帳號及撤銷 Session ↗</span></Link>
          <Link href="/admin/prize-pool"><b>獎池資訊管理</b><span>管理獎池來源、人工公布資料與歷史紀錄 ↗</span></Link>
        </div>
      </section>

      <section className="admin-dashboard-panel">
        <div className="admin-card-kicker">OWNER DRAW SIGNING & HSM POLICY</div>
        <h2>開獎輸入與發布安全規則</h2>
        <ol className="admin-dashboard-note">
          <li>輸入六個不重複的平码，以及一個不得與平码重複的特码；全部必須介於 01–49。</li>
          <li>瀏覽器在本機使用 RSA-OAEP-256 與 AES-256-GCM 加密開獎內容，並以 Owner PGP 私鑰簽署 manifest。</li>
          <li>PGP 私鑰及密碼只在本機使用；伺服器只接收密文、簽名及必要的公開驗證資料。</li>
          <li>API 驗證唯一 Owner 簽名、公鑰指紋、密文結構、期號及台北時間 21:00 排程。</li>
          <li>Worker 在指定時間透過 SoftHSM 解封內容金鑰、解密及驗證 commitment，成功後才發布不可變版本。</li>
          <li>更正必須建立新版本並保留舊版本與審計記錄，不可覆寫已發布號碼。</li>
        </ol>
        <p className="admin-dashboard-note">SoftHSM 是目前測試使用的軟體 HSM。正式商用前仍須完成實體 HSM、金鑰備援及災難恢復驗收。</p>
      </section>

      <footer className="admin-footer"><span>TAIWAN LOTTO · OWNER CONSOLE</span><Link href="/admin/dashboard">返回營運總覽 ↗</Link><span>唯一 Owner 身份 · MFA 保護</span></footer>
    </main>
  );
}
