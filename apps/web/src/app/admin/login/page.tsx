"use client";

import "./admin.css";
import Link from "next/link";
import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";

type AuthPhase = "login" | "change-password" | "verify-mfa";

function apiUrl(path: string) {
  // Same-origin proxy keeps the HttpOnly admin session first-party in browsers.
  return path;
}

export default function AdminLoginPage() {
  const router = useRouter();
  const [phase, setPhase] = useState<AuthPhase>("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [mfaFactorId, setMfaFactorId] = useState("");
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (phase === "login") {
        const response = await fetch(apiUrl("/api/v1/admin/auth/login"), {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json", "Accept": "application/json" },
          body: JSON.stringify({ username, password }),
          cache: "no-store",
        });
        const data = await response.json().catch(() => ({})) as {
          message?: string | string[];
          mustChangePassword?: boolean;
          mfaRequired?: boolean;
          mfaEnrollmentRequired?: boolean;
          mfaFactorId?: string | null;
        };
        if (!response.ok) throw new Error(Array.isArray(data.message) ? data.message.join("；") : data.message || "登入失敗，請檢查帳號密碼或伺服器設定。");
        if (data.mustChangePassword) {
          setPhase("change-password");
          setMessage("首次登入成功。請先設定新的管理員密碼，完成後才能進入營運後台。");
          return;
        }
        if (data.mfaRequired && data.mfaFactorId) {
          setMfaFactorId(data.mfaFactorId);
          setPhase("verify-mfa");
          setMessage("密碼正確。請輸入驗證器 App 的六位數代碼，完成第二階段驗證。");
          return;
        }
        if (data.mfaEnrollmentRequired) {
          router.replace("/admin/security?setupMfa=1");
          return;
        }
        router.replace("/admin/dashboard");
        return;
      }

      if (phase === "verify-mfa") {
        const endpoint = useRecoveryCode ? "/api/v1/admin/auth/mfa/verify-recovery" : "/api/v1/admin/auth/mfa/verify";
        const payload = useRecoveryCode ? { code: mfaCode } : { factorId: mfaFactorId, code: mfaCode };
        const response = await fetch(apiUrl(endpoint), {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json", "Accept": "application/json" },
          body: JSON.stringify(payload),
          cache: "no-store",
        });
        const data = await response.json().catch(() => ({})) as { message?: string | string[] };
        if (!response.ok) throw new Error(Array.isArray(data.message) ? data.message.join("；") : data.message || "MFA 驗證失敗。");
        router.replace("/admin/dashboard");
        return;
      }

      if (newPassword !== confirmPassword) throw new Error("兩次輸入的新密碼不一致。");
      const response = await fetch(apiUrl("/api/v1/admin/auth/change-password"), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify({ currentPassword: password, newPassword }),
        cache: "no-store",
      });
      const data = await response.json().catch(() => ({})) as { message?: string | string[]; mfaRequired?: boolean; mfaEnrollmentRequired?: boolean; mfaFactorId?: string | null };
      if (!response.ok) throw new Error(Array.isArray(data.message) ? data.message.join("；") : data.message || "密碼更新失敗。");
      if (data.mfaRequired && data.mfaFactorId) {
        setMfaFactorId(data.mfaFactorId);
        setPhase("verify-mfa");
        setMessage("密碼已更新。請完成 MFA 第二階段驗證。");
        return;
      }
      if (data.mfaEnrollmentRequired) {
        router.replace("/admin/security?setupMfa=1");
        return;
      }
      router.replace("/admin/dashboard");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "目前無法連線至管理 API。");
    } finally {
      setBusy(false);
    }
  }

  async function requestOwnerRecovery() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/v1/admin/owner/recovery/request", {
        method: "POST", credentials: "include", cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const data = await response.json().catch(() => ({})) as { message?: string | string[] };
      if (!response.ok) throw new Error(Array.isArray(data.message) ? data.message.join("；") : data.message || "恢復請求暫時無法處理");
      setMessage("若唯一 Owner 帳號已完成郵箱驗證，系統會寄送 15 分鐘有效的密碼恢復連結。恢復後仍須使用原有 MFA。");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "恢復請求暫時無法處理");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="admin-shell">
      <div className="admin-backdrop" />
      <header className="admin-topbar">
        <Link href="/" className="admin-brand"><span className="admin-brand-mark">台</span><span>台灣六合彩<small>OPERATIONS CONSOLE</small></span></Link>
        <div className="admin-top-meta"><span className="admin-secure-dot" /> ADMIN ACCESS <span className="admin-preview-tag">SECURE LOGIN</span></div>
      </header>

      <section className="admin-intro">
        <div className="admin-eyebrow">CONTROL ROOM / ACCESS GATE</div>
        <h1>管理後台</h1>
        <p>管理員專用入口。登入由後端驗證，使用 HttpOnly Session Cookie；不在瀏覽器儲存管理員密碼或 Session Token。</p>
      </section>

      <section className="admin-layout">
        <div className="admin-login-card">
          <div className="admin-card-kicker">AUTHORIZED PERSONNEL ONLY</div>
          <div className="admin-lock-icon"><span /></div>
          <h2>{phase === "login" ? "管理員登入" : phase === "change-password" ? "首次登入：修改密碼" : "雙重驗證"}</h2>
          <p className="admin-login-lead">
            {phase === "login" ? "使用伺服器設定的管理員帳號密碼登入。"
              : phase === "change-password" ? "為保護管理權限，初始密碼只能使用一次；新密碼至少 12 個字元。"
              : "請輸入驗證器 App 顯示的六位數代碼。每組代碼只能使用一次。"}
          </p>
          <div className="admin-auth-state"><i /> {phase === "login" ? "安全登入服務" : phase === "change-password" ? "必須完成密碼更新" : "MFA 第二階段驗證"}</div>

          <form onSubmit={submit}>
            {phase === "login" && (
              <>
                <label htmlFor="admin-account">管理員帳號</label>
                <input id="admin-account" type="text" autoComplete="username" value={username}
                  onChange={(event) => setUsername(event.target.value)} required maxLength={120} placeholder="輸入管理員帳號" />
              </>
            )}
            {phase !== "verify-mfa" && <>
              <label htmlFor="admin-password">{phase === "login" ? "管理員密碼" : "目前密碼"}</label>
              <input id="admin-password" type="password" autoComplete="current-password"
                value={password} onChange={(event) => setPassword(event.target.value)} required maxLength={256} placeholder="輸入密碼" />
            </>}

            {phase === "verify-mfa" && <>
              <label htmlFor="admin-mfa-code">{useRecoveryCode ? "恢復碼" : "六位數驗證碼"}</label>
              <input id="admin-mfa-code" type="text" inputMode="text" autoComplete="one-time-code" value={mfaCode}
                onChange={(event) => setMfaCode(event.target.value)} required maxLength={useRecoveryCode ? 24 : 6}
                placeholder={useRecoveryCode ? "輸入一組尚未使用的恢復碼" : "000000"} />
              <button type="button" className="admin-small-button" onClick={() => { setUseRecoveryCode(!useRecoveryCode); setMfaCode(""); }}>
                {useRecoveryCode ? "改用驗證器代碼" : "改用恢復碼"}
              </button>
            </>}


            {phase === "change-password" && (
              <>
                <label htmlFor="admin-new-password">新密碼（至少 12 個字元）</label>
                <input id="admin-new-password" type="password" autoComplete="new-password" value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)} required minLength={12} maxLength={256} placeholder="設定新的管理員密碼" />
                <label htmlFor="admin-confirm-password">再次確認新密碼</label>
                <input id="admin-confirm-password" type="password" autoComplete="new-password" value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)} required minLength={12} maxLength={256} placeholder="再次輸入新密碼" />
              </>
            )}

            {error && <div className="admin-form-error" role="alert">{error}</div>}
            {message && <div className="admin-form-message" role="status">{message}</div>}
            <button type="submit" disabled={busy} className="admin-login-button">
              {busy ? "正在安全驗證…" : phase === "login" ? "登入管理後台" : phase === "change-password" ? "儲存新密碼並繼續" : "驗證並進入管理後台"}
            </button>
          </form>

          <button type="button" className="admin-small-button" disabled={busy} onClick={() => void requestOwnerRecovery()}>
            {busy ? "正在處理…" : "Owner 忘記密碼？寄送緊急恢復連結"}
          </button>
          <div className="admin-login-note">
            開發環境可在尚未綁定 MFA 時完成初次密碼流程；正式環境必須先完成 TOTP 綁定與驗證，才能進入營運後台。綁定後登入須通過第二階段驗證；如無法使用驗證器，可使用尚未消耗的恢復碼。
          </div>
          <div className="admin-auth-foot"><span>SESSION</span><b>HttpOnly · Secure in production · 8 hours</b></div>
        </div>

        <div className="admin-overview">
          <div className="admin-overview-head">
            <div><span className="admin-card-kicker">ADMIN SECURITY</span><h2>登入與安全機制</h2></div>
            <span className="admin-status-chip">初期版本</span>
          </div>
          <div className="admin-module-list">
            <article className="admin-module"><span className="admin-module-code">01</span><div className="admin-module-copy"><b>管理員身份保護</b><p>管理權限僅供獲授權人員使用，登入時會核對管理員身份。</p></div><span className="admin-module-state">安全原則</span></article>
            <article className="admin-module"><span className="admin-module-code">02</span><div className="admin-module-copy"><b>帳戶密碼安全</b><p>管理員須使用個人專屬密碼；首次登入及必要的安全更新會要求更換密碼。</p></div><span className="admin-module-state">安全原則</span></article>
            <article className="admin-module"><span className="admin-module-code">03</span><div className="admin-module-copy"><b>登入狀態與權限管理</b><p>系統會管理登入狀態及操作權限，限制未授權的管理功能。</p></div><span className="admin-module-state">安全原則</span></article>
            <article className="admin-module"><span className="admin-module-code">04</span><div className="admin-module-copy"><b>額外身份驗證</b><p>管理帳戶可透過額外驗證程序提升保護；實際要求依帳戶安全設定執行。</p></div><span className="admin-module-state">安全原則</span></article>
            <article className="admin-module"><span className="admin-module-code">05</span><div className="admin-module-copy"><b>安全監控與紀錄</b><p>系統會保留必要的安全操作紀錄，以協助管理員識別及調查異常活動。</p></div><span className="admin-module-state">安全原則</span></article>
          </div>
          <div className="admin-next-steps">
            <span>安全提醒</span>
            <p>請勿共用管理員帳戶或密碼。若發現異常登入或未授權操作，請立即停止使用該工作階段並聯絡系統管理人員。</p>
          </div>
        </div>
      </section>

      <footer className="admin-footer"><span>TAIWAN LOTTO · ADMIN CONSOLE</span><Link href="/">返回網站首頁 ↗</Link><span>未經授權不得操作正式營運資料</span></footer>
    </main>
  );
}
