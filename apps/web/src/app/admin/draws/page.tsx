"use client";

import "../login/admin.css";
import Link from "next/link";
import AdminLogoutButton from "../admin-logout-button";
import { useCallback, useEffect, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";

type Draw = {
  round: string;
  commitment: string;
  scheduledAt: string;
  status: string;
  createdAt: string;
  mainNumbers?: number[];
  specialNumber?: number;
  releasedAt?: string;
};

function taipeiTime(value: string) {
  return new Intl.DateTimeFormat("zh-TW", {
    timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false
  }).format(new Date(value));
}

export default function AdminDrawsPage() {
  const [manifestText, setManifestText] = useState("");
  const [fileName, setFileName] = useState("");
  const [round, setRound] = useState("");
  const [releaseAt, setReleaseAt] = useState("");
  const [commitment, setCommitment] = useState("");
  const [draws, setDraws] = useState<Draw[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const request = useCallback(async (path: string, init?: RequestInit) => {
    const response = await fetch(path, {
      ...init, credentials: "same-origin", cache: "no-store",
      headers: { Accept: "application/json", ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers }
    });
    const data = await response.json().catch(() => ({})) as Record<string, any>;
    if (!response.ok) throw new Error(data.message || data.error || "API 請求失敗");
    return data;
  }, []);

  const load = useCallback(async () => {
    const data = await request("/api/v1/admin/draws");
    setDraws((data.draws ?? []) as Draw[]);
  }, [request]);

  useEffect(() => {
    let active = true;
    request("/api/v1/admin/draws").then(data => {
      if (active) setDraws((data.draws ?? []) as Draw[]);
    }).catch(reason => {
      if (active) setError(reason instanceof Error ? reason.message : "無法讀取開獎 API");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [request]);

  function inspectManifest(text: string) {
    setManifestText(text);
    setError("");
    try {
      const manifest = JSON.parse(text);
      setRound(String(manifest.round ?? ""));
      setReleaseAt(String(manifest.releaseAt ?? ""));
      setCommitment(String(manifest.commitment?.value ?? ""));
    } catch {
      setRound(""); setReleaseAt(""); setCommitment("");
      if (text.trim()) setError("檔案不是有效的 JSON manifest。");
    }
  }

  async function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    inspectManifest(await file.text());
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      const manifest = JSON.parse(manifestText);
      const data = await request("/api/v1/admin/draws", {
        method: "POST", body: JSON.stringify({ manifest })
      });
      setNotice(data.message || "已加入 SoftHSM 開獎佇列。");
      setManifestText(""); setFileName(""); setRound(""); setReleaseAt(""); setCommitment("");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "提交加密開獎檔失敗");
    } finally { setBusy(false); }
  }

  return <main className="admin-shell"><div className="admin-backdrop" />
    <header className="admin-topbar">
      <Link href="/" className="admin-brand"><span className="admin-brand-mark">台</span><span>台灣六合彩<small>OPERATIONS CONSOLE</small></span></Link>
      <div className="admin-top-meta">SECURE DRAW RELEASE <span className="admin-preview-tag">SOFTHSM</span></div>
      <AdminLogoutButton />
    </header>

    <section className="admin-intro">
      <div className="admin-eyebrow">CONTROL ROOM / DRAW OPERATIONS</div>
      <h1>手動輸入開獎號碼</h1>
      <p>在離線環境準備六個平码與一個特码，產生 PGP 簽名、加密的開獎 manifest，再將加密檔輸入此模組。伺服器不接收明文號碼。</p>
    </section>

    <section className="admin-dashboard-panel">
      <div className="admin-dashboard-head"><div><span className="admin-card-kicker">ENCRYPTED DRAW PACKAGE</span><h2>輸入加密開獎檔</h2></div><span className="admin-status-chip">21:00 GMT+8</span></div>
      <form className="admin-inline-form" onSubmit={submit}>
        <div className="admin-form-grid">
          <label className="wide">選擇離線產生的加密 manifest JSON 檔
            <input type="file" accept=".json,application/json" onChange={chooseFile} />
          </label>
          <label className="wide">或貼上完整加密 manifest JSON
            <textarea value={manifestText} onChange={event => { setFileName(""); inspectManifest(event.target.value); }} rows={8} spellCheck={false} placeholder='{"schema":"planb.draw.v1","project":"LUCKYCHAIN-PLAN-B", ...}' />
          </label>
        </div>
        {fileName && <p className="admin-dashboard-note">已選擇：{fileName}</p>}
        <div className="admin-dashboard-message">
          <b>加密檔案檢視（不會顯示明文開獎號碼）</b>
          <p>期號：{round || "尚未識別"}</p>
          <p>預定開獎時間：{releaseAt ? taipeiTime(releaseAt) + "（台北時間）" : "尚未識別"}</p>
          <p>SHA-256 Commitment：{commitment ? commitment.slice(0, 24) + "…" : "尚未識別"}</p>
        </div>
        <p className="admin-dashboard-note">提交後 API 會先驗證 OWNER PGP 簽名、公鑰指紋、密文格式與期號唯一性。Worker 到達簽名檔內指定的台北時間 21:00，才呼叫 SoftHSM 解封內容金鑰、解密並驗證 6 個平码與 1 個特码。此模組只接受加密檔，不能直接輸入明文號碼。</p>
        <p className="admin-dashboard-note">離線加密所需的當前 RSA 公鑰：<a href="/api/v1/draws/encryption-key" target="_blank" rel="noreferrer">取得开奖加密公鑰 JSON ↗</a>。OWNER PGP 私鑰必須與伺服器固定的公鑰指紋完全匹配，且必須留在離線電腦。</p>
        <button className="admin-action-button" type="submit" disabled={busy || !manifestText.trim()}>{busy ? "驗證並提交中…" : "驗證簽名並加入 SoftHSM 開獎佇列"}</button>
      </form>
    </section>

    <section className="admin-dashboard-panel">
      <div className="admin-dashboard-head"><div><span className="admin-card-kicker">RELEASE QUEUE</span><h2>開獎排程與釋出紀錄</h2></div><button className="admin-small-button" type="button" onClick={() => void load()}>重新整理</button></div>
      {loading ? <p className="admin-dashboard-note">正在讀取開獎 API…</p> : draws.length === 0 ? <p className="admin-dashboard-note">目前沒有已提交的開獎計畫。</p> :
        <div className="admin-round-list">{draws.map(draw => <article className="admin-round-item" key={draw.round}>
          <div className="admin-round-copy">
            <b>第 {draw.round} 期 · {draw.status === "completed" ? "已解密釋出" : draw.status === "scheduled" ? "等待 21:00 自動解密" : draw.status}</b>
            <small>預定時間：{taipeiTime(draw.scheduledAt)} GMT+8</small>
            <small>Commitment：{draw.commitment.slice(0, 32)}…</small>
            {draw.status === "completed" && <small>平码：{(draw.mainNumbers ?? []).map(n => String(n).padStart(2, "0")).join(" · ")}　特码：{String(draw.specialNumber ?? "").padStart(2, "0")}</small>}
            {draw.releasedAt && <small>解密釋出：{taipeiTime(draw.releasedAt)}</small>}
          </div>
          <span className="admin-status-chip">{draw.status === "completed" ? "已完成" : "排程中"}</span>
        </article>)}</div>}
    </section>

    <section className="admin-dashboard-panel">
      <div className="admin-card-kicker">CRYPTO RELEASE PIPELINE</div>
      <h2>解密與前端公布流程</h2>
      <ol className="admin-dashboard-note">
        <li>離線工具輸入六個平码及一个特码，生成 AES-256-GCM 密文。</li>
        <li>使用 SoftHSM 對應的 RSA 公鑰封裝內容金鑰；OWNER 離線 PGP 私鑰簽署 manifest。</li>
        <li>後台只上傳密文；API 驗證簽名並檢查開獎時間為台北時間 21:00。</li>
        <li>Worker 到時使用 SoftHSM 解密，驗證號碼及 SHA-256 commitment。</li>
        <li>公開 API 提供已驗證結果；首頁 2D 五行搖獎舞台依序揭曉六個平码，最後揭曉特码。</li>
      </ol>
      <p className="admin-dashboard-note">SoftHSM 是軟體 HSM 模擬器，適合目前測試流程；正式商用仍需在實體 HSM 上完成 PKCS#11 相容性與安全驗證。</p>
    </section>

    {error && <div className="admin-dashboard-message admin-form-error" role="alert">{error}</div>}
    {notice && <div className="admin-dashboard-message admin-form-message" role="status">{notice}</div>}
    <footer className="admin-footer"><span>TAIWAN LOTTO · SECURE DRAW</span><Link href="/admin/dashboard">返回營運總覽 ↗</Link><span>僅接受 PGP 簽名加密資料</span></footer>
  </main>;
}
