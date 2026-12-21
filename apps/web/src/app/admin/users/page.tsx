"use client";

import "../login/admin.css";
import Link from "next/link";
import AdminLogoutButton from "../admin-logout-button";
import { FormEvent, useCallback, useEffect, useState } from "react";

type Admin = {
  id: string;
  display_name: string;
  active: boolean;
  must_change_password: boolean;
  created_at: string;
  roles: string[];
  active_sessions: number;
  verified_mfa_factors: number;
};
const roles = [
  ["clue_editor", "線索編輯"],
  ["clue_reviewer", "線索審核"],
  ["draw_operator", "開獎操作"],
  ["special_custodian", "特碼保管覆核"],
  ["security_auditor", "安全稽核"],
] as const;
const apiBase = "";

export default function AdminUsersPage() {
  const [admins, setAdmins] = useState<Admin[]>([]);
  const [draftRoles, setDraftRoles] = useState<Record<string, string[]>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [newUsername, setNewUsername] = useState("");
  const [newDisplayName, setNewDisplayName] = useState("");
  const [newRoles, setNewRoles] = useState<string[]>(["clue_editor"]);
  const [createdPassword, setCreatedPassword] = useState("");
  const [ownerId, setOwnerId] = useState("");

  const load = useCallback(async () => {
    const response = await fetch(apiBase + "/api/v1/admin/users", { credentials: "include", cache: "no-store" });
    const data = await response.json().catch(() => ({})) as { administrators?: Admin[]; message?: string | string[] };
    if (!response.ok) throw new Error(Array.isArray(data.message) ? data.message.join("；") : data.message || "無法讀取管理員資料");
    const rows = data.administrators ?? [];
    setAdmins(rows);
    setDraftRoles(Object.fromEntries(rows.map((admin) => [admin.id, admin.roles.filter((role) => role !== "system_admin" && role !== "owner")])));
    const ownerResponse = await fetch(apiBase + "/api/v1/admin/owner/status", { credentials: "include", cache: "no-store" });
    const ownerData = await ownerResponse.json().catch(() => ({})) as { ownerAdminId?: string | null; message?: string | string[] };
    if (!ownerResponse.ok) throw new Error(Array.isArray(ownerData.message) ? ownerData.message.join("；") : ownerData.message || "無法讀取 Owner 身份");
    setOwnerId(ownerData.ownerAdminId ?? "");
  }, []);

  useEffect(() => {
    let alive = true;
    load().catch((reason: unknown) => { if (alive) setError(reason instanceof Error ? reason.message : "無法連線"); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [load]);

  function toggleRole(adminId: string, role: string, checked: boolean) {
    setDraftRoles((current) => {
      const existing = current[adminId] ?? [];
      return { ...current, [adminId]: checked ? [...existing, role] : existing.filter((value) => value !== role) };
    });
  }

  async function saveRoles(adminId: string) {
    setSaving(adminId); setError(""); setNotice("");
    try {
      const response = await fetch(apiBase + "/api/v1/admin/users/" + encodeURIComponent(adminId) + "/roles", {
        method: "PATCH", credentials: "include", cache: "no-store",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify({ roles: draftRoles[adminId] ?? [] }),
      });
      const data = await response.json().catch(() => ({})) as { message?: string | string[] };
      if (!response.ok) throw new Error(Array.isArray(data.message) ? data.message.join("；") : data.message || "權限更新失敗");
      await load();
      setNotice("管理員角色已更新，變更已寫入審計紀錄。");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "權限更新失敗"); }
    finally { setSaving(""); }
  }

  async function createAdmin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(""); setNotice(""); setCreatedPassword("");
    try {
      const response = await fetch(apiBase + "/api/v1/admin/users", {
        method: "POST", credentials: "include", cache: "no-store",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify({ username: newUsername, displayName: newDisplayName, roles: newRoles }),
      });
      const data = await response.json().catch(() => ({})) as { initialPassword?: string; message?: string | string[] };
      if (!response.ok) throw new Error(Array.isArray(data.message) ? data.message.join("；") : data.message || "建立管理員失敗");
      setCreatedPassword(data.initialPassword ?? "");
      setNewUsername(""); setNewDisplayName(""); setNewRoles(["clue_editor"]);
      await load();
      setNotice("管理員帳號已建立。請立即安全地交付一次性初始密碼。");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "建立管理員失敗"); }
  }

  async function requestElevation(admin: Admin) {
    setError(""); setNotice(""); setSaving(admin.id);
    try {
      const response = await fetch(apiBase + "/api/v1/admin/owner/elevations/" + encodeURIComponent(admin.id) + "/request", {
        method: "POST", credentials: "include", cache: "no-store",
        headers: { "Accept": "application/json" },
      });
      const data = await response.json().catch(() => ({})) as { message?: string | string[]; expiresInMinutes?: number };
      if (!response.ok) throw new Error(Array.isArray(data.message) ? data.message.join("；") : data.message || "升權申請失敗");
      setNotice("已向唯一 Owner 郵箱發送一次性升權核准連結。核准後，該管理員仍須完成 MFA 才會取得 system_admin。");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "升權申請失敗"); }
    finally { setSaving(""); }
  }

  async function revokeSessions(admin: Admin) {
    setError(""); setNotice("");
    try {
      const response = await fetch(apiBase + "/api/v1/admin/users/" + encodeURIComponent(admin.id) + "/sessions/revoke", {
        method: "POST", credentials: "include", cache: "no-store",
        headers: { "Accept": "application/json" },
      });
      const data = await response.json().catch(() => ({})) as { revokedCount?: number; message?: string | string[] };
      if (!response.ok) throw new Error(Array.isArray(data.message) ? data.message.join("；") : data.message || "撤銷 Session 失敗");
      await load();
      setNotice(`已撤銷 ${data.revokedCount ?? 0} 個管理員 Session。`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "撤銷 Session 失敗"); }
  }

  async function resetPassword(admin: Admin) {
    setError(""); setNotice(""); setCreatedPassword("");
    try {
      const response = await fetch(apiBase + "/api/v1/admin/users/" + encodeURIComponent(admin.id) + "/reset-password", {
        method: "POST", credentials: "include", cache: "no-store",
        headers: { "Accept": "application/json" },
      });
      const data = await response.json().catch(() => ({})) as { temporaryPassword?: string; message?: string | string[] };
      if (!response.ok) throw new Error(Array.isArray(data.message) ? data.message.join("；") : data.message || "重設密碼失敗");
      setCreatedPassword(data.temporaryPassword ?? "");
      await load();
      setNotice("已重設管理員密碼，該帳號的既有 Session 已全部撤銷。");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "重設密碼失敗"); }
  }

  async function setActive(admin: Admin) {
    setError(""); setNotice("");
    try {
      const response = await fetch(apiBase + "/api/v1/admin/users/" + encodeURIComponent(admin.id) + "/active", {
        method: "PATCH", credentials: "include", cache: "no-store",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify({ active: !admin.active }),
      });
      const data = await response.json().catch(() => ({})) as { message?: string | string[] };
      if (!response.ok) throw new Error(Array.isArray(data.message) ? data.message.join("；") : data.message || "帳號狀態更新失敗");
      await load();
      setNotice(admin.active ? "帳號已停用，所有有效 Session 已撤銷。" : "帳號已重新啟用。");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "帳號狀態更新失敗"); }
  }

  return (
    <main className="admin-shell">
      <div className="admin-backdrop" />
      <header className="admin-topbar"><Link href="/" className="admin-brand"><span className="admin-brand-mark">台</span><span>台灣六合彩<small>OPERATIONS CONSOLE</small></span></Link><div className="admin-top-meta">IDENTITY & ACCESS <span className="admin-preview-tag">RBAC</span></div><AdminLogoutButton/></header>
      <section className="admin-intro"><div className="admin-eyebrow">CONTROL ROOM / ACCESS CONTROL</div><h1>管理員與權限</h1><p>檢視管理員帳號、有效 Session、MFA 綁定狀態，並調整管理角色。系統會阻止移除最後一位系統管理員。</p></section>
      <section className="admin-dashboard-panel">
        <div className="admin-dashboard-head"><div><span className="admin-card-kicker">INVITE ADMINISTRATOR</span><h2>建立管理員帳號</h2></div></div>
        <form className="admin-inline-form" onSubmit={createAdmin}>
          <div className="admin-form-grid">
            <label>登入帳號<input value={newUsername} onChange={(event) => setNewUsername(event.target.value)} required minLength={3} maxLength={48} pattern="[a-zA-Z0-9][a-zA-Z0-9._-]{2,47}" placeholder="例如 editor01" /></label>
            <label>管理員顯示名稱<input value={newDisplayName} onChange={(event) => setNewDisplayName(event.target.value)} required maxLength={120} placeholder="例如 線索編輯一號" /></label>
          </div>
          <div className="admin-role-grid admin-invite-roles">
            {roles.map(([role, label]) => <label key={role}><input type="checkbox" checked={newRoles.includes(role)} onChange={(event) => setNewRoles((current) => event.target.checked ? [...current, role] : current.filter((value) => value !== role))} />{label}<small>{role}</small></label>)}
          </div>
          <button className="admin-action-button" type="submit" disabled={newRoles.length === 0}>建立帳號並產生一次性密碼</button>
        </form>
        {createdPassword && <div className="admin-one-time-password"><b>一次性臨時密碼（只顯示本次）</b><code>{createdPassword}</code><button type="button" className="admin-small-button" onClick={() => void navigator.clipboard?.writeText(createdPassword)}>複製初始密碼</button><p>請透過安全管道交付。管理員首次登入後必須立即更改密碼。</p></div>}
      </section>
      <section className="admin-dashboard-panel">
        <div className="admin-dashboard-head"><div><span className="admin-card-kicker">ADMINISTRATOR DIRECTORY</span><h2>管理員帳號</h2></div><span className="admin-status-chip">{admins.length} 個帳號</span></div>
        {loading && <div className="admin-dashboard-message">正在讀取管理員資料…</div>}
        {!loading && admins.length === 0 && <div className="admin-dashboard-message">目前沒有管理員帳號。</div>}
        <div className="admin-user-list">
          {admins.map((admin) => (
            <article className="admin-user-card" key={admin.id}>
              <div className="admin-user-head"><div><b>{admin.display_name}</b><small>{admin.id}</small></div><div className="admin-user-status"><span className={admin.active ? "admin-module-state ready" : "admin-module-state partial"}>{admin.active ? "ACTIVE" : "DISABLED"}</span><button type="button" className="admin-small-button" onClick={() => void revokeSessions(admin)}>撤銷 Session</button><button type="button" className="admin-small-button" onClick={() => void resetPassword(admin)}>重設密碼</button><button type="button" className="admin-small-button" onClick={() => void setActive(admin)}>{admin.active ? "停用帳號" : "啟用帳號"}</button></div></div>
              <div className="admin-user-stats">{admin.roles.includes("owner") && <span className="admin-status-chip">UNIQUE OWNER</span>}{admin.roles.includes("system_admin") && <span className="admin-status-chip">SYSTEM ADMIN</span>}<span>有效 Session：{admin.active_sessions}</span><span>MFA 裝置：{admin.verified_mfa_factors}</span><span>{admin.must_change_password ? "需要修改密碼" : "密碼已設定"}</span></div>
              <div className="admin-role-grid">
                {roles.map(([role, label]) => (
                  <label key={role}><input type="checkbox" checked={(draftRoles[admin.id] ?? []).includes(role)} onChange={(event) => toggleRole(admin.id, role, event.target.checked)} />{label}<small>{role}</small></label>
                ))}
              </div>
              <div className="admin-user-actions">{admin.id !== ownerId && !admin.roles.includes("system_admin") && <button className="admin-small-button" disabled={saving === admin.id} onClick={() => void requestElevation(admin)}>{saving === admin.id ? "送出中…" : "申請 system_admin 升權"}</button>}<button className="admin-action-button" disabled={saving === admin.id || admin.id === ownerId || JSON.stringify(draftRoles[admin.id] ?? []) === JSON.stringify(admin.roles.filter((role) => role !== "system_admin" && role !== "owner"))} onClick={() => void saveRoles(admin.id)}>{admin.id === ownerId ? "Owner 固定角色" : saving === admin.id ? "儲存中…" : "儲存角色變更"}</button></div>
            </article>
          ))}
        </div>
      </section>
      {error && <div className="admin-dashboard-message admin-form-error" role="alert">{error}</div>}
      {notice && <div className="admin-dashboard-message admin-form-message" role="status">{notice}</div>}
      <footer className="admin-footer"><span>TAIWAN LOTTO · ADMIN CONSOLE</span><Link href="/admin/dashboard">返回營運總覽 ↗</Link><span>權限變更均留下審計事件</span></footer>
    </main>
  );
}
