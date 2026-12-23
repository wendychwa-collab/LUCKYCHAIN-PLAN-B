"use client";

import "../login/admin.css";
import Link from "next/link";
import AdminLogoutButton from "../admin-logout-button";
import { useEffect, useState } from "react";

type Overview = {
  generatedAt: string;
  database: string;
  metrics: Record<string, number | null>;
  availability: Record<string, boolean>;
  note: string;
};

const metricLabels: Array<[string, string]> = [
  ["activeAdmins", "啟用管理員"],
  ["activeSessions", "有效管理 Session"],
  ["auditEvents", "審計事件"],
  ["fallbackRuns", "特碼備援執行"],
];

export default function AdminDashboardPage() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "unauthorized" | "forbidden" | "error">("loading");
  const [authMessage, setAuthMessage] = useState("");
  const [isVerifiedOwner, setIsVerifiedOwner] = useState(false);

  useEffect(() => {
    const accessController = new AbortController();
    fetch("/api/v1/admin/manual-special-signer/access", { credentials: "include", cache: "no-store", signal: accessController.signal })
      .then(async response => response.ok ? response.json() as Promise<{ isOwner?: boolean }> : null)
      .then(data => { if (!accessController.signal.aborted) setIsVerifiedOwner(data?.isOwner === true); })
      .catch(() => { if (!accessController.signal.aborted) setIsVerifiedOwner(false); });
    return () => accessController.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/v1/admin/overview", {
      method: "GET",
      credentials: "include",
      cache: "no-store",
      signal: controller.signal,
      headers: { "Accept": "application/json" },
    }).then(async (response) => {
      if (response.status === 401 || response.status === 403) {
        const payload = await response.json().catch(() => ({})) as { message?: string | string[] };
        const detail = Array.isArray(payload.message) ? payload.message.join("；") : payload.message;
        setAuthMessage(detail || (response.status === 401
          ? "API 未收到有效的管理員 Session Cookie，或該 Session 已逾期／撤銷。"
          : "Session 已送達，但未通過角色、MFA 時效或其他管理權限檢查。"));
        setState(response.status === 401 ? "unauthorized" : "forbidden");
        return;
      }
      if (!response.ok) throw new Error("API unavailable");
      const data = await response.json() as Overview;
      setOverview(data);
      setState("ready");
    }).catch((error: unknown) => {
      if (error instanceof Error && error.name === "AbortError") return;
      setState("error");
    });
    return () => controller.abort();
  }, []);

  return (
    <main className="admin-shell">
      <div className="admin-backdrop" />
      <header className="admin-topbar">
        <Link href="/" className="admin-brand"><span className="admin-brand-mark">台</span><span>台灣六合彩<small>OPERATIONS CONSOLE</small></span></Link>
        <div className="admin-top-meta"><span className="admin-secure-dot" /> RESTRICTED ADMIN AREA <span className="admin-preview-tag">LIVE API</span></div>
        <AdminLogoutButton/>
      </header>

      <section className="admin-intro">
        <div className="admin-eyebrow">CONTROL ROOM / OVERVIEW</div>
        <h1>營運總覽</h1>
        <p>此頁讀取後端即時資料。所有資料請求均由 API 驗證管理員 Session、MFA 時效及角色權限。</p>
      </section>

      <section className="admin-dashboard-panel admin-quick-links">
        <div className="admin-dashboard-head"><div><span className="admin-card-kicker">OPERATIONS</span><h2>管理功能入口</h2></div></div>
        <div className="admin-quick-link-grid">
          <Link href="/admin/prize-pool"><b>獎池資訊管理</b><span>輸入今日獎池金額、幣別及來源說明，保留歷次公布紀錄 ↗</span></Link>
          <Link href="/admin/draws"><b>手動輸入開獎號碼</b><span>上傳 PGP 簽名加密檔，由 SoftHSM 按 GMT+8 21:00 自動解密並發布 ↗</span></Link>
          {isVerifiedOwner && <Link href="/admin/owner"><b>Owner 最高權限</b><span>管理唯一 Owner 身份、緊急恢復與權限治理 ↗</span></Link>}\n          {isVerifiedOwner && <Link href="/admin/draws"><b>手動輸入開獎號碼</b><span>Owner 專屬：提交 PGP 簽名加密檔，由 SoftHSM 按 GMT+8 21:00 解密並發布 ↗</span></Link>}
          <Link href="/admin/audit"><b>操作與安全紀錄</b><span>查閱登入、MFA、角色變更及操作審計 ↗</span></Link>
          <Link href="/admin/special-fallback"><b>特碼自動備援</b><span>查看備援狀態；啟用與停用僅限唯一 Owner ↗</span></Link>
          <Link href="/admin/security"><b>管理員安全設定</b><span>TOTP 驗證器、恢復碼與 MFA 裝置管理 ↗</span></Link>
        </div>
      </section>

      <section className="admin-dashboard-panel">
        <div className="admin-dashboard-head">
          <div><span className="admin-card-kicker">SYSTEM STATUS</span><h2>平台營運狀態</h2></div>
          <span className="admin-status-chip">{state === "ready" ? "資料已同步" : state === "loading" ? "連線中" : state === "unauthorized" ? "Session 無效" : state === "forbidden" ? "權限檢查未通過" : "連線異常"}</span>
        </div>

        {state === "loading" && <div className="admin-dashboard-message">正在安全連線至管理 API…</div>}
        {(state === "unauthorized" || state === "forbidden") && (
          <div className="admin-dashboard-message">
            <strong>{state === "unauthorized" ? "管理員 Session 未被 API 接受" : "管理員 Session 存在，但權限檢查未通過"}</strong>
            <p>{authMessage}</p>
            {state === "forbidden" && <p>常見原因包括 MFA 驗證已超過 15 分鐘、帳戶角色不符合此頁要求，或仍需完成首次密碼／MFA 設定。這不代表一定需要重新登入。</p>}
            <Link href="/admin/login">前往管理員入口 ↗</Link>
          </div>
        )}
        {state === "error" && (
          <div className="admin-dashboard-message">
            <strong>目前無法取得後台資料</strong>
            <p>請確認後台 API 服務、ADMIN_API_ORIGIN 及資料庫遷移狀態。系統不會以假資料填補 API 失敗。</p>
          </div>
        )}
        {state === "ready" && overview && (
          <>
            <div className="admin-dashboard-metrics">
              {metricLabels.map(([key, label]) => (
                <article key={key}>
                  <strong>{overview.metrics[key] === null ? "—" : overview.metrics[key]}</strong>
                  <span>{label}</span>
                </article>
              ))}
            </div>
            <div className="admin-dashboard-health">
              <div><b>資料庫連線</b><span className="admin-health-ok">已連線</span></div>
              {Object.entries(overview.availability).map(([key, available]) => (
                <div key={key}><b>{key}</b><span className={available ? "admin-health-ok" : "admin-health-warn"}>{available ? "資料表可用" : "尚未部署遷移"}</span></div>
              ))}
            </div>
            <p className="admin-dashboard-updated">最後同步：{new Date(overview.generatedAt).toLocaleString("zh-TW", { timeZone: "Asia/Taipei" })}</p>
            <p className="admin-dashboard-note">{overview.note}</p>
          </>
        )}
      </section>
      <footer className="admin-footer"><span>TAIWAN LOTTO · ADMIN CONSOLE</span><Link href="/admin/login">管理員入口</Link><span>所有管理操作均須經 API 授權</span></footer>
    </main>
  );
}
