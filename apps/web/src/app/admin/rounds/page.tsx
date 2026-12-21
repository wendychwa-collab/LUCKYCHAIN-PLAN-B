"use client";

import "../login/admin.css";
import Link from "next/link";
import AdminLogoutButton from "../admin-logout-button";
import { useCallback, useEffect, useState } from "react";

type Round = {
  id: string;
  round_number: number;
  slug: string;
  title: string;
  status: string;
  rules_version: number;
  clue_count: number;
  clue_version_count: number;
  draw_at: string | null;
  source_media_uri?: string | null;
};
type ClueVersion = { id: string; version: number; title: string; body: string | null; workflow_status: string; created_at: string; scheduled_at: string | null };
type Clue = {
  id: string;
  clue_key: string;
  kind: string;
  version: number | null;
  title: string | null;
  body: string | null;
  publication_status: string | null;
  latest_version_id: string | null;
  workflow_status: string | null;
  scheduled_at: string | null;
  media_uri?: string | null;
};

type Recognition = { roundNumbers?: string[]; slugs?: string[]; titles?: string[]; drawAtOptions?: string[]; clueKeys?: string[]; clueKinds?: string[]; clueTitles?: string[]; clueBodies?: string[] };
const apiBase = "";
const DEFAULT_ROUND_DOC = "---\nround_number:\nslug:\ntitle:\ndraw_at:\n---\n# 獎期公告\n\n在此編輯完整獎期公告與規則。";
const DEFAULT_CLUE_DOC = "---\nclue_key:\nkind: riddle\ntitle:\n---\n# 線索內容\n\n在此編輯完整線索文檔。";
const DEFAULT_VERSION_DOC = "---\ntitle:\nscheduled_at:\n---\n# 線索版本內容\n\n在此編輯完整文檔。";
function parseDocument(source: string) {
  const match = source.match(/^\s*---\s*\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/);
  const metadata: Record<string, string> = {};
  if (match) for (const line of match[1].split(/\r?\n/)) {
    const separator = line.indexOf(":");
    if (separator > 0) metadata[line.slice(0, separator).trim()] = line.slice(separator + 1).trim();
  }
  return { metadata, body: match ? source.slice(match[0].length).trim() : source.trim() };
}
function formatDocument(metadata: Record<string, string>, body: string) {
  return "---\n" + Object.entries(metadata).map(([key, value]) => key + ": " + value).join("\n") + "\n---\n\n" + body;
}

export default function AdminRoundsPage() {
  const [rounds, setRounds] = useState<Round[]>([]);
  const [clues, setClues] = useState<Clue[]>([]);
  const [versionHistory, setVersionHistory] = useState<ClueVersion[]>([]);
  const [historyFor, setHistoryFor] = useState("");
  const [selected, setSelected] = useState<Round | null>(null);
  const [roundDoc, setRoundDoc] = useState(DEFAULT_ROUND_DOC);
  const [clueDoc, setClueDoc] = useState(DEFAULT_CLUE_DOC);
  const [versionDoc, setVersionDoc] = useState(DEFAULT_VERSION_DOC);
  const [selectedClue, setSelectedClue] = useState<Clue | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const request = useCallback(async (path: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set("Accept", "application/json");
    if (init?.body) headers.set("Content-Type", "application/json");
    const response = await fetch(apiBase + path, {
      ...init,
      credentials: "include",
      cache: "no-store",
      headers,
    });
    const data = await response.json().catch(() => ({})) as Record<string, unknown>;
    if (!response.ok) {
      const message = data.message;
      throw new Error(Array.isArray(message) ? message.join("；") : typeof message === "string" ? message : "API 請求失敗");
    }
    return data;
  }, []);

  const loadRounds = useCallback(async () => {
    const data = await request("/api/v1/admin/rounds");
    setRounds((data.rounds ?? []) as Round[]);
  }, [request]);

  const loadClues = useCallback(async (round: Round) => {
    const data = await request("/api/v1/admin/rounds/" + encodeURIComponent(round.id) + "/clues");
    setClues((data.clues ?? []) as Clue[]);
  }, [request]);

  useEffect(() => {
    let alive = true;
    request("/api/v1/admin/rounds").then((data) => {
      if (alive) setRounds((data.rounds ?? []) as Round[]);
    }).catch((reason: unknown) => {
      if (alive) setError(reason instanceof Error ? reason.message : "無法連線至管理 API");
    }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [request]);

  async function recognize(target: "round" | "clue") {
    const source = target === "round" ? roundDoc : clueDoc;
    const parsed = parseDocument(source);
    if (!parsed.body) { setError("請先在文檔編輯器輸入內容。"); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await request("/api/v1/admin/rounds/recognize", { method: "POST", body: JSON.stringify({ target, text: parsed.body }) });
      const options = (result.suggestions ?? {}) as Recognition;
      if (target === "round") {
        const number = options.roundNumbers?.[0] ?? parsed.metadata.round_number ?? "";
        setRoundDoc(formatDocument({
          round_number: number,
          slug: options.slugs?.[0] ?? parsed.metadata.slug ?? (number ? "luckychain-round-" + number : ""),
          title: options.titles?.[0] ?? parsed.metadata.title ?? "",
          draw_at: options.drawAtOptions?.[0] ?? parsed.metadata.draw_at ?? "",
        }, parsed.body));
      } else {
        setClueDoc(formatDocument({
          clue_key: options.clueKeys?.[0] ?? parsed.metadata.clue_key ?? "",
          kind: options.clueKinds?.[0] ?? parsed.metadata.kind ?? "riddle",
          title: options.clueTitles?.[0] ?? parsed.metadata.title ?? "",
        }, options.clueBodies?.[0] ?? parsed.body));
      }
      setNotice("AI 識別完成；資料已寫入同一份文檔，可直接核對與修改。");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "自動識別失敗"); }
    finally { setBusy(false); }
  }

  async function createRound() {
    const { metadata, body } = parseDocument(roundDoc);
    const roundNumber = Number(metadata.round_number), drawAt = metadata.draw_at ?? "";
    if (!Number.isInteger(roundNumber) || roundNumber < 1 || !metadata.slug || !metadata.title || !drawAt || Number.isNaN(Date.parse(drawAt)) || !body) {
      setError("請在文檔標頭填寫 round_number、slug、title、draw_at，並補上獎期正文。"); return;
    }
    setBusy(true); setError(""); setNotice("");
    try {
      await request("/api/v1/admin/rounds", { method: "POST", body: JSON.stringify({ roundNumber, slug: metadata.slug, title: metadata.title, rulesVersion: 1, drawAt: new Date(drawAt).toISOString() }) });
      setRoundDoc(DEFAULT_ROUND_DOC); await loadRounds(); setNotice("已建立草稿獎期。尚未發布，不會出現在公開端。");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "建立獎期失敗"); }
    finally { setBusy(false); }
  }

  async function selectRound(round: Round) {
    setSelected(round); setSelectedClue(null); setError(""); setNotice("");
    try { await loadClues(round); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "讀取線索失敗"); }
  }

  async function createClue() {
    if (!selected) return;
    const { metadata, body } = parseDocument(clueDoc);
    if (!metadata.clue_key || !metadata.kind || !metadata.title || !body) { setError("請在文檔標頭填寫 clue_key、kind、title，並補上線索正文。"); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      await request("/api/v1/admin/rounds/" + encodeURIComponent(selected.id) + "/clues", { method: "POST", body: JSON.stringify({ clueKey: metadata.clue_key, kind: metadata.kind, title: metadata.title, body }) });
      setClueDoc(DEFAULT_CLUE_DOC); await loadClues(selected); await loadRounds(); setNotice("線索已建立為第 1 版草稿。");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "建立線索失敗"); }
    finally { setBusy(false); }
  }

  async function addVersion() {
    if (!selected || !selectedClue) return;
    const { metadata, body } = parseDocument(versionDoc);
    if (!metadata.title || !body) { setError("請在文檔標頭填寫 title，並補上完整版本正文。"); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      await request("/api/v1/admin/rounds/" + encodeURIComponent(selected.id) + "/clues/" + encodeURIComponent(selectedClue.id) + "/versions", { method: "POST", body: JSON.stringify({ title: metadata.title, body }) });
      await loadClues(selected); await loadRounds(); setNotice("已新增線索版本，舊版本保留不覆寫。"); setSelectedClue(null);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "新增版本失敗"); }
    finally { setBusy(false); }
  }

  async function recognizeVersion() {
    const parsed = parseDocument(versionDoc);
    if (!parsed.body) { setError("請先在文檔編輯器輸入版本內容。"); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await request("/api/v1/admin/rounds/recognize", { method: "POST", body: JSON.stringify({ target: "clue", text: parsed.body }) });
      const options = (result.suggestions ?? {}) as Recognition;
      setVersionDoc(formatDocument({ title: options.clueTitles?.[0] ?? parsed.metadata.title ?? "", scheduled_at: parsed.metadata.scheduled_at ?? "" }, options.clueBodies?.[0] ?? parsed.body));
      setNotice("新版本識別完成，結果已填入同一份文檔。");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "新版本識別失敗"); }
    finally { setBusy(false); }
  }

  async function toggleVersionHistory(clue: Clue) {
    if (historyFor === clue.id) { setHistoryFor(""); setVersionHistory([]); return; }
    if (!selected) return;
    setError("");
    try {
      const data = await request("/api/v1/admin/rounds/" + encodeURIComponent(selected.id) + "/clues/" +
        encodeURIComponent(clue.id) + "/versions");
      setVersionHistory((data.versions ?? []) as ClueVersion[]);
      setHistoryFor(clue.id);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "無法讀取線索版本歷史"); }
  }

  async function roundAction(round: Round, action: "publish" | "close") {
    setBusy(true); setError(""); setNotice("");
    try {
      await request("/api/v1/admin/rounds/" + encodeURIComponent(round.id) + "/" + action, { method: "POST" });
      await loadRounds();
      setNotice(action === "publish" ? "獎期已正式發布。" : "獎期已關閉。");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "獎期狀態更新失敗"); }
    finally { setBusy(false); }
  }

  async function workflowAction(clue: Clue, action: "submit-review" | "review" | "publish" | "schedule", body: Record<string, unknown> = {}) {
    if (!selected || !clue.latest_version_id) return;
    if (action === "schedule") {
      const scheduledAt = parseDocument(versionDoc).metadata.scheduled_at ?? "";
      if (!scheduledAt || Number.isNaN(Date.parse(scheduledAt))) { setError("請在版本文檔的 scheduled_at 欄位填寫有效 ISO-8601 時間。"); return; }
      body = { scheduledAt: new Date(scheduledAt).toISOString() };
    }
    setBusy(true); setError(""); setNotice("");
    try {
      await request("/api/v1/admin/rounds/" + encodeURIComponent(selected.id) + "/clues/" +
        encodeURIComponent(clue.id) + "/versions/" + encodeURIComponent(clue.latest_version_id) + "/" + action, {
          method: "POST", body: JSON.stringify(body),
        });
      await loadClues(selected);
      setNotice(action === "submit-review" ? "已送交線索審核。" : action === "review" ? "審核決定已記錄。" : action === "publish" ? "線索已發布。" : "線索發布時間已排程。");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "線索流程操作失敗"); }
    finally { setBusy(false); }
  }

  return (
    <main className="admin-shell">
      <div className="admin-backdrop" />
      <header className="admin-topbar">
        <Link href="/" className="admin-brand"><span className="admin-brand-mark">台</span><span>台灣六合彩<small>OPERATIONS CONSOLE</small></span></Link>
        <div className="admin-top-meta">ROUND & CLUE MANAGEMENT <span className="admin-preview-tag">REVIEW & PUBLISH</span></div>
        <AdminLogoutButton/>
      </header>
      <section className="admin-intro">
        <div className="admin-eyebrow">CONTROL ROOM / CONTENT OPERATIONS</div>
        <h1>獎期與線索管理</h1>
        <p>建立獎期草稿、追加線索及新增線索版本。線索採用草稿、送審、獨立審核、排程及發布流程；已建立的版本不會被覆寫。</p>
      </section>
      <section className="admin-dashboard-panel">
        <div className="admin-dashboard-head"><div><span className="admin-card-kicker">ROUND REGISTER</span><h2>獎期清單</h2></div><Link className="admin-back-link" href="/admin/dashboard">返回營運總覽 ↗</Link></div>
        {loading && <div className="admin-dashboard-message">正在讀取獎期資料…</div>}
        {!loading && rounds.length === 0 && <div className="admin-dashboard-message">目前沒有獎期資料。可先建立一個草稿獎期。</div>}
        <div className="admin-round-list">
          {rounds.map((round) => (
            <article key={round.id} className={selected?.id === round.id ? "admin-round-item active" : "admin-round-item"}>
              <button type="button" className="admin-round-select" onClick={() => void selectRound(round)}>
                <span className="admin-round-number">#{round.round_number}</span>
                <span className="admin-round-copy"><b>{round.title}</b><small>{round.slug} · 規則版本 {round.rules_version} · 開獎 {round.draw_at ? new Date(round.draw_at).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false }) : "未設定（舊期數）"}</small></span>
                <span className="admin-round-stats">{round.status} · {round.clue_count} 線索 / {round.clue_version_count} 版本</span>
              </button>
              {round.status === "draft" && <button type="button" className="admin-small-button" disabled={busy} onClick={() => void roundAction(round, "publish")}>發布獎期</button>}
              {round.status === "published" && <button type="button" className="admin-small-button" disabled={busy} onClick={() => void roundAction(round, "close")}>關閉獎期</button>}
            </article>
          ))}
        </div>
        <section className="admin-inline-form">
          <h3>建立新獎期草稿</h3>
          <p className="admin-dashboard-note">請在同一份文檔中填寫獎期標頭與正文；不再拆成多個輸入框。</p>
          <textarea className="admin-document-editor" rows={18} spellCheck={false} value={roundDoc} onChange={event => setRoundDoc(event.target.value)} />
          <div className="admin-document-actions">
            <button className="admin-small-button" type="button" disabled={busy || !parseDocument(roundDoc).body} onClick={() => void recognize("round")}>AI 識別獎期文檔</button>
            <button className="admin-action-button" type="button" disabled={busy} onClick={() => void createRound()}>確認並建立草稿獎期</button>
          </div>
        </section>
      </section>

      {selected && (
        <section className="admin-dashboard-panel admin-round-detail">
          <div className="admin-dashboard-head"><div><span className="admin-card-kicker">CLUE VERSIONING</span><h2>{selected.title} · 線索管理</h2></div><span className="admin-status-chip">{selected.status}</span></div>
          <div className="admin-clue-list">
            {clues.length === 0 && <p className="admin-dashboard-note">此獎期尚無線索。</p>}
            {clues.map((clue) => (
              <article className="admin-clue-item admin-clue-workflow" key={clue.id}>
                <div className="admin-clue-main"><b>{clue.title ?? clue.clue_key}</b><p>{clue.clue_key} · {clue.kind} · 第 {clue.version ?? 0} 版 · 流程：{clue.workflow_status ?? "draft"}</p></div>
                <div className="admin-clue-actions">
                  {(clue.workflow_status === null || clue.workflow_status === "draft" || clue.workflow_status === "rejected") && <button type="button" className="admin-small-button" disabled={busy} onClick={() => void workflowAction(clue, "submit-review")}>送交審核</button>}
                  {clue.workflow_status === "submitted" && <>
                    <button type="button" className="admin-small-button" disabled={busy} onClick={() => void workflowAction(clue, "review", { decision: "approve" })}>審核通過</button>
                    <button type="button" className="admin-small-button" disabled={busy} onClick={() => void workflowAction(clue, "review", { decision: "reject" })}>退回修改</button>
                  </>}
                  {clue.workflow_status === "approved" && <>
                    <button type="button" className="admin-small-button" onClick={() => { setSelectedClue(clue); setVersionDoc(formatDocument({ title: clue.title ?? "", scheduled_at: clue.scheduled_at ?? "" }, clue.body ?? "")); }}>編輯發布文檔／設定時間</button>
                    <button type="button" className="admin-small-button" disabled={busy} onClick={() => void workflowAction(clue, "publish")}>立即發布</button>
                  </>}
                  {clue.workflow_status === "scheduled" && <>
                    <span className="admin-module-state partial">排程：{clue.scheduled_at ? new Date(clue.scheduled_at).toLocaleString("zh-TW") : "待發布"}</span>
                    {clue.scheduled_at && new Date(clue.scheduled_at).getTime() <= Date.now() && <button type="button" className="admin-small-button" disabled={busy} onClick={() => void workflowAction(clue, "publish")}>執行發布</button>}
                  </>}
                  <button type="button" className="admin-small-button" onClick={() => { setSelectedClue(clue); setVersionDoc(formatDocument({ title: clue.title ?? "", scheduled_at: clue.scheduled_at ?? "" }, clue.body ?? "")); }}>新增版本</button>
                  <button type="button" className="admin-small-button" onClick={() => void toggleVersionHistory(clue)}>版本歷史</button>
                </div>
              {historyFor === clue.id && (
                <div className="admin-version-history">
                  <b>版本歷史</b>
                  {versionHistory.map((version) => (
                    <div className="admin-version-history-row" key={version.id}>
                      <span>v{version.version}</span><b>{version.title}</b><em>{version.workflow_status}</em>
                      <small>{new Date(version.created_at).toLocaleString("zh-TW")}</small>
                      {version.body && <p>{version.body}</p>}
                    </div>
                  ))}
                </div>
              )}
              </article>
            ))}
          </div>
          <section className="admin-inline-form">
            <h3>新增線索（第 1 版）</h3>
            <p className="admin-dashboard-note">線索代碼、類型及標題放在文檔標頭；正文直接在同一編輯器編寫。</p>
            <textarea className="admin-document-editor" rows={16} spellCheck={false} value={clueDoc} onChange={event => setClueDoc(event.target.value)} />
            <div className="admin-document-actions">
              <button className="admin-small-button" type="button" disabled={busy || !parseDocument(clueDoc).body} onClick={() => void recognize("clue")}>AI 識別線索文檔</button>
              <button className="admin-action-button" type="button" disabled={busy} onClick={() => void createClue()}>確認並新增線索草稿</button>
            </div>
          </section>
          {selectedClue && (
            <section className="admin-inline-form">
              <h3>編輯「{selectedClue.clue_key}」的版本文檔</h3>
              <p className="admin-dashboard-note">標頭 title 用於版本名稱；scheduled_at 可選填 ISO-8601 排程時間。</p>
              <textarea className="admin-document-editor" rows={16} spellCheck={false} value={versionDoc} onChange={event => setVersionDoc(event.target.value)} />
              <div className="admin-document-actions">
                <button className="admin-small-button" type="button" disabled={busy || !parseDocument(versionDoc).body} onClick={() => void recognizeVersion()}>AI 識別版本文檔</button>
                <button className="admin-action-button" type="button" disabled={busy} onClick={() => void addVersion()}>追加新版本</button>
                {selectedClue.workflow_status === "approved" && <button className="admin-small-button" type="button" disabled={busy} onClick={() => void workflowAction(selectedClue, "schedule")}>依文檔時間排程發布</button>}
                <button className="admin-small-button" type="button" onClick={() => setSelectedClue(null)}>取消</button>
              </div>
            </section>
          )}
        </section>
      )}
      {error && <div className="admin-dashboard-message admin-form-error" role="alert">{error}</div>}
      {notice && <div className="admin-dashboard-message admin-form-message" role="status">{notice}</div>}
      <footer className="admin-footer"><span>TAIWAN LOTTO · ADMIN CONSOLE</span><Link href="/admin/dashboard">營運總覽</Link><span>新增資料預設為草稿，不會自動公開</span></footer>
    </main>
  );
}
