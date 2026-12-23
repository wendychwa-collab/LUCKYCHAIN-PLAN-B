"use client";

import "../login/admin.css";
import Link from "next/link";
import AdminLogoutButton from "../admin-logout-button";
import { FormEvent, useCallback, useEffect, useState } from "react";

type Factor = { id: string; factor_kind: string; label: string; verified_at: string | null; created_at: string };
type Enrollment = { factorId: string; secret: string; otpauthUri: string; instructions: string };
const apiBase = "";

export default function AdminSecurityPage() {
  const [factors, setFactors] = useState<Factor[]>([]);
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [label, setLabel] = useState("管理員手機驗證器");
  const [code, setCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const request = useCallback(async (path: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set("Accept", "application/json");
    if (init?.body) headers.set("Content-Type", "application/json");
    const response = await fetch(apiBase + path, { ...init, headers, credentials: "include", cache: "no-store" });
    const data = await response.json().catch(() => ({})) as Record<string, unknown>;
    if (!response.ok) {
      const message = data.message;
      throw new Error(Array.isArray(message) ? message.join("；") : typeof message === "string" ? message : "安全設定 API 請求失敗");
    }
    return data;
  }, []);

  const loadStatus = useCallback(async () => {
    const data = await request("/api/v1/admin/auth/mfa/status");
    setFactors((data.factors ?? []) as Factor[]);
  }, [request]);

  useEffect(() => {
    let alive = true;
    request("/api/v1/admin/auth/mfa/status").then((data) => {
      if (alive) setFactors((data.factors ?? []) as Factor[]);
    }).catch((reason: unknown) => {
      if (alive) setError(reason instanceof Error ? reason.message : "無法讀取 MFA 狀態");
    }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [request]);

  async function beginEnrollment() {
    setBusy(true); setError(""); setNotice("");
    try {
      const data = await request("/api/v1/admin/auth/mfa/enroll", {
        method: "POST", body: JSON.stringify({ label }),
      });
      setEnrollment(data as Enrollment);
      setNotice("已產生一次性綁定密鑰。請先加入驗證器，再輸入六位數代碼確認。");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "無法開始 MFA 綁定"); }
    finally { setBusy(false); }
  }

  async function verifyEnrollment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!enrollment) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const data = await request("/api/v1/admin/auth/mfa/verify", {
        method: "POST", body: JSON.stringify({ factorId: enrollment.factorId, code }),
      });
      setRecoveryCodes((data.recoveryCodes ?? []) as string[]);
      setEnrollment(null); setCode("");
      await loadStatus();
      setNotice("MFA 已成功啟用。請立即保存下方一次性恢復碼。");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "MFA 驗證失敗"); }
    finally { setBusy(false); }
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      if (newPassword !== confirmPassword) throw new Error("兩次輸入的新密碼不一致。");
      await request("/api/v1/admin/auth/change-password", {
        method: "POST",
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword(""); setNewPassword(""); setConfirmPassword("");
      setNotice("密碼已更新，其他管理員 Session 已撤銷。");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "密碼更新失敗"); }
    finally { setBusy(false); }
  }

  const verifiedCount = factors.filter((factor) => factor.verified_at).length;

  return (
    <main className="admin-shell">
      <div className="admin-backdrop" />
      <header className="admin-topbar">
        <Link href="/" className="admin-brand"><span className="admin-brand-mark">台</span><span>台灣六合彩<small>OPERATIONS CONSOLE</small></span></Link>
        <div className="admin-top-meta">ADMIN SECURITY <span className="admin-preview-tag">MFA SETTINGS</span></div>
        <AdminLogoutButton/>
      </header>
      <section className="admin-intro">
        <div className="admin-eyebrow">CONTROL ROOM / SECURITY SETTINGS</div>
        <h1>管理員安全設定</h1>
        <p>所有環境都必須先完成 MFA 綁定才能進入營運功能。啟用後，每次登入都需要第二階段驗證；涉及 Owner 權限管理的操作要求最近 15 分鐘內完成 MFA。</p>
      </section>


      <section className="admin-dashboard-panel">
        <div className="admin-dashboard-head"><div><span className="admin-card-kicker">PASSWORD ROTATION</span><h2>修改管理員密碼</h2></div></div>
        <form className="admin-inline-form" onSubmit={changePassword}>
          <div className="admin-form-grid">
            <label className="wide">目前密碼<input type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required maxLength={256} /></label>
            <label>新密碼（至少 12 個字元）<input type="password" autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} required minLength={12} maxLength={256} /></label>
            <label>確認新密碼<input type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} required minLength={12} maxLength={256} /></label>
          </div>
          <button className="admin-action-button" type="submit" disabled={busy}>更新密碼並撤銷其他 Session</button>
        </form>
      </section>
      <section className="admin-dashboard-panel">
        <div className="admin-dashboard-head"><div><span className="admin-card-kicker">AUTHENTICATOR FACTORS</span><h2>雙重驗證裝置</h2></div><span className="admin-status-chip">{verifiedCount > 0 ? "MFA 已啟用" : "尚未啟用"}</span></div>
        {loading && <div className="admin-dashboard-message">正在讀取安全設定…</div>}
        {!loading && factors.map((factor) => (
          <article className="admin-clue-item" key={factor.id}>
            <div><b>{factor.label}</b><p>{factor.factor_kind.toUpperCase()} · {factor.verified_at ? "已驗證啟用" : "尚未完成驗證"} · 建立於 {new Date(factor.created_at).toLocaleString("zh-TW")}</p></div>
            <span className={factor.verified_at ? "admin-module-state ready" : "admin-module-state partial"}>{factor.verified_at ? "ACTIVE" : "PENDING"}</span>
          </article>
        ))}
        {!loading && factors.length === 0 && <p className="admin-form-error">尚未啟用 MFA。正式環境會限制營運功能，請先完成驗證器綁定。</p>}

        {!enrollment && (
          <div className="admin-inline-form">
            <h3>新增 TOTP 驗證器</h3>
            <div className="admin-form-grid">
              <label className="wide">裝置名稱<input value={label} onChange={(event) => setLabel(event.target.value)} maxLength={80} /></label>
            </div>
            <button type="button" className="admin-action-button" disabled={busy} onClick={() => void beginEnrollment()}>產生綁定密鑰</button>
          </div>
        )}

        {enrollment && (
          <div className="admin-inline-form">
            <h3>使用驗證器 App 完成綁定</h3>
            <p className="admin-dashboard-note">{enrollment.instructions}</p>
            <label className="admin-secret-label">一次性設定密鑰</label>
            <div className="admin-secret-value">{enrollment.secret}</div>
            <button type="button" className="admin-small-button" onClick={() => void navigator.clipboard?.writeText(enrollment.secret)}>複製密鑰</button>
            <p className="admin-dashboard-note">在 Google Authenticator、Microsoft Authenticator、1Password 或其他 TOTP App 中選擇「手動輸入設定金鑰」，帳號名稱可填管理員帳號。</p>
            <form onSubmit={verifyEnrollment}>
              <label htmlFor="mfa-setup-code">驗證器顯示的六位數代碼</label>
              <input id="mfa-setup-code" className="admin-mfa-code-input" inputMode="numeric" autoComplete="one-time-code" value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} required pattern="[0-9]{6}" placeholder="000000" />
              <button className="admin-action-button" type="submit" disabled={busy || code.length !== 6}>驗證並啟用 MFA</button>
              <button className="admin-small-button" type="button" onClick={() => { setEnrollment(null); setCode(""); }}>取消</button>
            </form>
          </div>
        )}
      </section>

      {recoveryCodes.length > 0 && (
        <section className="admin-dashboard-panel">
          <div className="admin-dashboard-head"><div><span className="admin-card-kicker">ONE-TIME RECOVERY</span><h2>一次性恢復碼</h2></div><span className="admin-status-chip">只顯示一次</span></div>
          <p className="admin-form-error">請立即離線保存這十組恢復碼。每組只能使用一次；離開此頁後不會再次顯示。</p>
          <div className="admin-recovery-grid">{recoveryCodes.map((value) => <code key={value}>{value}</code>)}</div>
          <button type="button" className="admin-action-button" onClick={() => void navigator.clipboard?.writeText(recoveryCodes.join("\n"))}>複製全部恢復碼</button>
          <Link href="/admin/dashboard" className="admin-action-button" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", textDecoration: "none", marginTop: 12 }}>
            已保存恢復碼，進入營運後台 →
          </Link>
        </section>
      )}

      {verifiedCount > 0 && recoveryCodes.length === 0 && (
        <section className="admin-dashboard-panel">
          <div className="admin-dashboard-head"><div><span className="admin-card-kicker">ADMIN CONSOLE</span><h2>MFA 已啟用</h2></div></div>
          <p className="admin-dashboard-note">驗證器已完成綁定。你可以返回營運後台。</p>
          <Link href="/admin/dashboard" className="admin-action-button" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", textDecoration: "none" }}>
            進入營運後台 →
          </Link>
        </section>
      )}

      {error && <div className="admin-dashboard-message admin-form-error" role="alert">{error}</div>}
      {notice && <div className="admin-dashboard-message admin-form-message" role="status">{notice}</div>}
      <footer className="admin-footer"><span>TAIWAN LOTTO · ADMIN CONSOLE</span><Link href="/admin/dashboard">返回營運總覽 ↗</Link><span>恢復碼只可使用一次</span></footer>
    </main>
  );
}
