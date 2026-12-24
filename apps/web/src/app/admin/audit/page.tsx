"use client";

import "../login/admin.css";
import Link from "next/link";
import AdminLogoutButton from "../admin-logout-button";
import { useCallback, useEffect, useState } from "react";

type AuditEvent = {
  id: string;
  created_at: string;
  actor_admin_id: string | null;
  actor_name: string | null;
  event_type: string;
  entity_type: string;
  entity_id: string;
  metadata: Record<string, unknown>;
  source: "admin" | "security";
};
const apiBase = "";

export default function AdminAuditPage() {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [source, setSource] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);

  const load = useCallback(async (nextOffset = 0, nextSource = source) => {
    setLoading(true); setError("");
    try {
      const query = new URLSearchParams({ limit: "50", offset: String(nextOffset), source: nextSource });
      const response = await fetch(apiBase + "/api/v1/admin/audit/events?" + query.toString(), { credentials: "include", cache: "no-store" });
      const data = await response.json().catch(() => ({})) as { events?: AuditEvent[]; total?: number; message?: string | string[] };
      if (!response.ok) throw new Error(Array.isArray(data.message) ? data.message.join("；") : data.message || "無法讀取審計紀錄");
      setEvents(data.events ?? []); setTotal(data.total ?? 0); setOffset(nextOffset);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "無法連線"); }
    finally { setLoading(false); }
  }, [source]);

  useEffect(() => { void load(0, source); }, [load, source]);

  return (
    <main className="admin-shell">
      <div className="admin-backdrop" />
      <header className="admin-topbar"><Link href="/" className="admin-brand"><span className="admin-brand-mark">L</span><span>Luckychain<small>OPERATIONS CONSOLE</small></span></Link><div className="admin-top-meta">SECURITY & AUDIT <span className="admin-preview-tag">APPEND ONLY</span></div><AdminLogoutButton/></header>
      <section className="admin-intro"><div className="admin-eyebrow">CONTROL ROOM / AUDIT TRAIL</div><h1>操作與安全紀錄</h1><p>透過後端審計 API 集中檢視管理員操作、登入、密碼更新、MFA 驗證、角色變更及開獎排程紀錄。</p></section>
      <section className="admin-dashboard-panel">
        <div className="admin-dashboard-head"><div><span className="admin-card-kicker">IMMUTABLE EVENT STREAM</span><h2>審計事件</h2></div><span className="admin-status-chip">{total} 筆紀錄</span></div>
        <div className="admin-audit-toolbar"><label>事件來源<select value={source} onChange={(event) => setSource(event.target.value)}><option value="all">全部事件</option><option value="admin">管理操作</option><option value="security">安全事件</option></select></label><button className="admin-small-button" onClick={() => void load(offset, source)}>重新整理</button></div>
        {loading && <div className="admin-dashboard-message">正在讀取審計紀錄…</div>}
        {!loading && events.length === 0 && <div className="admin-dashboard-message">目前沒有符合條件的事件。</div>}
        <div className="admin-audit-list">
          {events.map((event) => (
            <article className="admin-audit-item" key={event.source + event.id}>
              <div className="admin-audit-meta"><span className={event.source === "security" ? "admin-audit-kind security" : "admin-audit-kind"}>{event.source === "security" ? "SECURITY" : "ADMIN"}</span><time>{new Date(event.created_at).toLocaleString("zh-TW", { timeZone: "Asia/Taipei" })}</time></div>
              <b>{event.event_type}</b>
              <p>{event.actor_name ?? "系統／未知管理員"} · {event.entity_type} · {event.entity_id}</p>
              <details><summary>查看事件資料</summary><pre>{JSON.stringify(event.metadata, null, 2)}</pre></details>
            </article>
          ))}
        </div>
        <div className="admin-audit-pagination"><button className="admin-small-button" disabled={offset === 0 || loading} onClick={() => void load(Math.max(0, offset - 50), source)}>上一頁</button><span>{total === 0 ? 0 : offset + 1}–{Math.min(offset + events.length, total)} / {total}</span><button className="admin-small-button" disabled={offset + 50 >= total || loading} onClick={() => void load(offset + 50, source)}>下一頁</button></div>
      </section>
      {error && <div className="admin-dashboard-message admin-form-error" role="alert">{error}</div>}
      <footer className="admin-footer"><span>Luckychain · ADMIN CONSOLE</span><Link href="/admin/dashboard">返回營運總覽 ↗</Link><span>紀錄由後端 API 提供，管理介面不提供刪除功能</span></footer>
    </main>
  );
}
