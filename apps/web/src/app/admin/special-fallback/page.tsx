"use client";

import "../login/admin.css";
import Link from "next/link";
import AdminLogoutButton from "../admin-logout-button";
import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import * as openpgp from "openpgp";

type RoundState = { id: string; round_number: number; title: string; status: string; draw_at: string | null; draw_state: string | null; manual_special_submitted: boolean; manual_submitted_at: string | null; fallback_status: string | null; fallback_selected_at: string | null; fallback_failure: string | null; release_request_id: string | null; release_request_status: string | null; release_requested_by: string | null; release_approved_by: string | null; release_expires_at: string | null; can_approve_release_request: boolean; can_submit_manual: boolean; can_request_release: boolean };
type SignerConfig = { ready: boolean; encryptionReady?: boolean; fingerprint: string | null; encryptionPublicKey: string | null; reason: string | null };
type Settings = {
  enabled: boolean;
  trigger_hour: number;
  trigger_minute: number;
  timezone: string;
  updated_at?: string;
  latest_status?: string | null;
  latest_selected_at?: string | null;
  latest_failure?: string | null;
  worker_status?: string | null;
  worker_reason?: string | null;
  worker_last_seen_at?: string | null;
  worker_ready?: boolean;
};
const apiBase = "";

export default function SpecialFallbackPage() {
  const router = useRouter();
  const pathname = usePathname();
  const ownerManualPage = pathname === "/admin/owner/manual-special";
  const ownerFallbackPage = pathname === "/admin/owner/special-fallback";
  const [settings, setSettings] = useState<Settings | null>(null);
  const [rounds, setRounds] = useState<RoundState[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [manualNumbers, setManualNumbers] = useState<Record<string, string>>({});
  const [expandedManualRound, setExpandedManualRound] = useState<string | null>(null);
  const [manualPrivateKey, setManualPrivateKey] = useState("");
  const [manualPassphrase, setManualPassphrase] = useState("");
  const [manualMfaCode, setManualMfaCode] = useState("");
  const [signerConfig, setSignerConfig] = useState<SignerConfig | null>(null);
  const [isVerifiedOwner, setIsVerifiedOwner] = useState(false);
  const [fallbackMfaCode, setFallbackMfaCode] = useState("");
  const [submittingRound, setSubmittingRound] = useState<string | null>(null);
  const [releaseReasons, setReleaseReasons] = useState<Record<string, string>>({});
  const [releaseBusy, setReleaseBusy] = useState<string | null>(null);

  function goBack() {
    const state = window.history.state as { idx?: number } | null;
    if (typeof state?.idx === "number" && state.idx > 0) {
      router.back();
      return;
    }
    router.push("/admin/dashboard");
  }

  const load = useCallback(async () => {
    const response = await fetch(apiBase + "/api/v1/admin/settings/special-fallback", {
      credentials: "include", cache: "no-store", headers: { "Accept": "application/json" },
    });
    const data = await response.json().catch(() => ({})) as Settings & { message?: string | string[] };
    if (!response.ok) throw new Error(Array.isArray(data.message) ? data.message.join("；") : data.message || "無法讀取特碼備援設定");
    setSettings(data);
    const ownerResponse = await fetch(apiBase + "/api/v1/admin/manual-special-signer/access", { credentials: "include", cache: "no-store", headers: { "Accept": "application/json" } });
    const ownerData = await ownerResponse.json().catch(() => ({})) as { isOwner?: boolean };
    setIsVerifiedOwner(ownerResponse.ok && ownerData.isOwner === true);
    const signerResponse = await fetch(apiBase + "/api/v1/admin/manual-special-signer/config", { credentials: "include", cache: "no-store", headers: { "Accept": "application/json" } });
    const signerData = await signerResponse.json().catch(() => ({})) as SignerConfig & { message?: string };
    if (!signerResponse.ok) throw new Error(signerData.message || "無法讀取 PGP 簽名者狀態");
    setSignerConfig(signerData);
    const roundsResponse = await fetch(apiBase + "/api/v1/admin/settings/special-fallback/rounds", {
      credentials: "include", cache: "no-store", headers: { "Accept": "application/json" },
    });
    const roundsData = await roundsResponse.json().catch(() => ({})) as { rounds?: RoundState[]; message?: string | string[] };
    if (!roundsResponse.ok) throw new Error(Array.isArray(roundsData.message) ? roundsData.message.join("；") : roundsData.message || "無法讀取各獎期備援狀態");
    setRounds(roundsData.rounds ?? []);
  }, []);

  useEffect(() => {
    let alive = true;
    load().catch((reason: unknown) => { if (alive) setError(reason instanceof Error ? reason.message : "無法連線"); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [load]);


  async function verifyOwnerMfaStepUp(code: string) {
    if (!/^\d{6}$/.test(code)) throw new Error("請先輸入 Owner 驗證器 App 的 6 位數 TOTP。");
    const statusResponse = await fetch(apiBase + "/api/v1/admin/auth/mfa/status", { credentials: "include", cache: "no-store" });
    const status = await statusResponse.json().catch(() => ({})) as { factors?: Array<{ id: string; factor_kind: string; verified_at: string | null }>; message?: string | string[] };
    if (!statusResponse.ok) throw new Error(Array.isArray(status.message) ? status.message.join("；") : status.message || "無法讀取 Owner MFA 狀態");
    const factor = status.factors?.find(item => item.factor_kind === "totp" && item.verified_at);
    if (!factor) throw new Error("Owner 尚未設定已驗證的 TOTP MFA，請先完成 MFA 綁定。");
    const verifyResponse = await fetch(apiBase + "/api/v1/admin/auth/mfa/verify", {
      method: "POST", credentials: "include", cache: "no-store",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({ factorId: factor.id, code }),
    });
    const verifyData = await verifyResponse.json().catch(() => ({})) as { message?: string | string[] };
    if (!verifyResponse.ok) throw new Error(Array.isArray(verifyData.message) ? verifyData.message.join("；") : verifyData.message || "Owner TOTP MFA 驗證失敗");
  }

  async function submitManualSpecial(roundId: string) {
    const raw = manualNumbers[roundId] ?? "";
    const number = Number(raw);
    if (!/^\d+$/.test(raw) || number < 1 || number > 49) { setError("請輸入 1 至 49 的整數特碼。"); return; }
    if (!/^\d{6}$/.test(manualMfaCode)) { setError("請輸入 Owner 驗證器 App 的 6 位數 TOTP。"); return; }
    if (!manualPrivateKey.trim() || !signerConfig?.ready || !signerConfig.encryptionPublicKey) {
      setError("請先完成唯一 Owner 的 PGP 簽名者註冊、平台 PGP 金鑰設定及免費主金鑰設定。"); return;
    }
    setSubmittingRound(roundId); setError(""); setNotice("");
    try {
      await verifyOwnerMfaStepUp(manualMfaCode);
      const challengeResponse = await fetch(apiBase + "/api/v1/admin/manual-special-signer/challenge", {
        method: "POST", credentials: "include", cache: "no-store",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify({ roundId }),
      });
      const challenge = await challengeResponse.json().catch(() => ({})) as { challengeId?: string; nonce?: string; message?: string | string[] };
      if (!challengeResponse.ok || !challenge.challengeId || !challenge.nonce) throw new Error(Array.isArray(challenge.message) ? challenge.message.join("；") : challenge.message || "無法取得一次性 PGP 挑戰");
      const parsed = await openpgp.readPrivateKey({ armoredKey: manualPrivateKey.trim() });
      const signingKey = parsed.isDecrypted() ? parsed : await openpgp.decryptKey({ privateKey: parsed, passphrase: manualPassphrase });
      const platformKey = await openpgp.readKey({ armoredKey: signerConfig.encryptionPublicKey });
      const payload = { number, roundId, challengeId: challenge.challengeId, nonce: challenge.nonce };
      const ciphertext = await openpgp.encrypt({ message: await openpgp.createMessage({ text: JSON.stringify(payload) }), encryptionKeys: platformKey, format: "armored" });
      const envelope = { roundId, challengeId: challenge.challengeId, nonce: challenge.nonce, issuedAt: Date.now(), ciphertext };
      const signedEnvelope = await openpgp.sign({ message: await openpgp.createCleartextMessage({ text: JSON.stringify(envelope) }), signingKeys: signingKey });
      const response = await fetch(apiBase + "/api/v1/admin/settings/special-fallback/rounds/" + encodeURIComponent(roundId) + "/manual", {
        method: "POST", credentials: "include", cache: "no-store",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify({ signedEnvelope }),
      });
      const data = await response.json().catch(() => ({})) as { commitment?: string; message?: string | string[] };
      if (!response.ok) throw new Error(Array.isArray(data.message) ? data.message.join("；") : data.message || "PGP 人工特碼提交失敗");
      setManualNumbers(current => ({ ...current, [roundId]: "" }));
      setManualPrivateKey(""); setManualPassphrase(""); setManualMfaCode("");
      setNotice("PGP 簽名已驗證，特碼已解密並由 Render Secret 主金鑰包裝保管。承諾值：" + (data.commitment ?? "已建立"));
      await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "PGP 人工特碼提交失敗"); }
    finally { setSubmittingRound(null); }
  }

  async function requestManualRelease(roundId: string) {
    const reason = (releaseReasons[roundId] ?? "").trim();
    if (reason.length < 10 || reason.length > 500) {
      setError("請輸入 10 至 500 字的特碼釋出原因。");
      return;
    }
    setReleaseBusy(roundId); setError(""); setNotice("");
    try {
      const response = await fetch(apiBase + "/api/v1/admin/settings/special-fallback/rounds/" + encodeURIComponent(roundId) + "/release-requests", {
        method: "POST", credentials: "include", cache: "no-store",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify({ reason }),
      });
      const data = await response.json().catch(() => ({})) as { status?: string; message?: string | string[] };
      if (!response.ok) throw new Error(Array.isArray(data.message) ? data.message.join("；") : data.message || "建立特碼覆核申請失敗");
      setReleaseReasons((current) => ({ ...current, [roundId]: "" }));
      setNotice("已送出特碼釋出申請，必須由另一位特碼保管員獨立覆核。");
      await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "建立覆核申請失敗"); }
    finally { setReleaseBusy(null); }
  }

  async function decideManualRelease(requestId: string, decision: "approve" | "reject") {
    setReleaseBusy(requestId); setError(""); setNotice("");
    try {
      const response = await fetch(apiBase + "/api/v1/admin/settings/special-fallback/release-requests/" + encodeURIComponent(requestId) + "/" + decision, {
        method: "POST", credentials: "include", cache: "no-store",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: decision === "reject" ? JSON.stringify({ reason: "經獨立覆核後拒絕此項特碼釋出申請" }) : undefined,
      });
      const data = await response.json().catch(() => ({})) as { status?: string; message?: string | string[] };
      if (!response.ok) throw new Error(Array.isArray(data.message) ? data.message.join("；") : data.message || "覆核操作失敗");
      setNotice(decision === "approve" ? "覆核已通過；五分鐘內僅專用 Worker 可單次取用，頁面不會顯示特碼。" : "已拒絕特碼釋出申請。");
      await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "覆核操作失敗"); }
    finally { setReleaseBusy(null); }
  }

  async function verifyFallbackOwnerMfa() {
    const code = fallbackMfaCode.replace(/\\s/g, "");
    if (!/^\\d{6}$/.test(code)) throw new Error("請輸入 Owner 驗證器 App 的 6 位數 TOTP。");
    const statusResponse = await fetch(apiBase + "/api/v1/admin/auth/mfa/status", { credentials: "include", cache: "no-store" });
    const status = await statusResponse.json().catch(() => ({})) as { factors?: Array<{ id: string; factor_kind: string; verified_at: string | null }> };
    if (!statusResponse.ok) throw new Error("無法讀取 Owner MFA 狀態。");
    const factor = status.factors?.find(item => item.factor_kind === "totp" && item.verified_at);
    if (!factor) throw new Error("Owner 尚未設定已驗證的 TOTP MFA。");
    const verifyResponse = await fetch(apiBase + "/api/v1/admin/auth/mfa/verify", {
      method: "POST", credentials: "include", cache: "no-store",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({ factorId: factor.id, code }),
    });
    const verifyData = await verifyResponse.json().catch(() => ({})) as { message?: string | string[] };
    if (!verifyResponse.ok) throw new Error(Array.isArray(verifyData.message) ? verifyData.message.join("；") : verifyData.message || "Owner TOTP MFA 驗證失敗。");
  }

  async function setEnabled(enabled: boolean) {
    setSaving(true); setError(""); setNotice("");
    try {
      if (!isVerifiedOwner) throw new Error("只有已驗證的唯一 Owner 可以管理自動備援。");
      await verifyFallbackOwnerMfa();
      const response = await fetch(apiBase + "/api/v1/admin/settings/special-fallback", {
        method: "PATCH", credentials: "include", cache: "no-store",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      const data = await response.json().catch(() => ({})) as Settings & { message?: string | string[] };
      if (!response.ok) throw new Error(Array.isArray(data.message) ? data.message.join("；") : data.message || "設定更新失敗");
      setSettings((current) => current ? { ...current, ...data } : data);
      setFallbackMfaCode("");
      setNotice(enabled ? "特碼自動備援已啟用。請確認排程 Worker 已部署並持續運行。" : "特碼自動備援已停用。");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "設定更新失敗"); }
    finally { setSaving(false); }
  }

  return (
    <main className="admin-shell">
      <div className="admin-backdrop" />
        <header className="admin-topbar"><Link href="/" className="admin-brand"><span className="admin-brand-mark">L</span><span>Luckychain<small>OPERATIONS CONSOLE</small></span></Link><div className="admin-top-meta">{ownerManualPage ? "OWNER MANUAL SPECIAL ENTRY" : "SPECIAL NUMBER FALLBACK"} <span className="admin-preview-tag">{ownerManualPage || ownerFallbackPage ? "OWNER ONLY" : "STATUS VIEW"}</span></div><div className="admin-top-actions"><button type="button" className="admin-top-back-button" onClick={goBack}>← 返回上一頁</button><AdminLogoutButton/></div></header>
       <section className="admin-intro"><div className="admin-eyebrow">CONTROL ROOM / DRAW SAFETY</div><h1>{ownerManualPage ? "Owner 專屬人工特碼輸入" : ownerFallbackPage ? "Owner 專屬特碼自動備援" : "特碼自動備援狀態"}</h1><p>{isVerifiedOwner && <><Link href="/admin/owner">返回 Owner 最高權限 ↗</Link> · <Link href="/admin/special-fallback/signer">管理唯一 PGP 簽名憑證 ↗</Link> · <Link href="/admin/owner/special-fallback">Owner 自動備援設定 ↗</Link></>}{!isVerifiedOwner && "此頁僅顯示備援運作狀態；人工特碼提交、簽名憑證與 Owner 設定僅限唯一已驗證 Owner 存取。"}</p><p>{ownerManualPage ? "只有已驗證的唯一 Owner 可以按獎期提交人工特碼。可在獎期開獎前任何時間提交；提交內容由 Owner 的 PGP 私鑰簽名、平台 PGP 公鑰加密，再由免費的 Render Secret 主金鑰包裝保管。" : ownerFallbackPage ? "只有已驗證的唯一 Owner 可以啟用或停用自動備援。系統只會在指定獎期仍未提交人工特碼、到達備援時間且未開獎時執行。" : "此頁只供檢視特碼自動備援狀態；啟用、停用及人工提交均已移至 Owner 最高權限頁面。"}</p></section>

      <section className="admin-dashboard-panel">
        <div className="admin-dashboard-head"><div><span className="admin-card-kicker">ROUND-BY-ROUND STATUS</span><h2>各獎期特碼狀態</h2></div><span className="admin-status-chip">{rounds.length} 個獎期</span></div>
        {rounds.length === 0 && <p className="admin-dashboard-note">目前尚無獎期資料。</p>}
        <div className="admin-fallback-round-list">
          {rounds.map((round) => (
            <article key={round.id} className="admin-fallback-round">
              <div><b>#{round.round_number} · {round.title}</b><small>{round.status}</small></div>
              <span className={round.manual_special_submitted ? "admin-module-state ready" : "admin-module-state partial"}>{round.manual_special_submitted ? "已提交人工特碼" : "尚未提交人工特碼"}</span>
              <span className="admin-fallback-run-state">備援：{round.fallback_status ?? "未執行"}</span>
              {round.fallback_failure && <p className="admin-form-error">錯誤：{round.fallback_failure}</p>}
              {round.manual_submitted_at && <small>人工提交：{new Date(round.manual_submitted_at).toLocaleString("zh-TW", { timeZone: "Asia/Taipei" })}</small>}
              {round.fallback_selected_at && <small>備援選取：{new Date(round.fallback_selected_at).toLocaleString("zh-TW", { timeZone: "Asia/Taipei" })}</small>}
              {round.draw_at && <small>正式開獎：{new Date(round.draw_at).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false })} · 鏈上狀態：{round.draw_state ?? "尚未建立"}</small>}
              {round.manual_special_submitted && (round.draw_state === "six_revealed" || !!round.release_request_id) && (
                <div className="admin-inline-form">
                  <h3>特碼雙人覆核與釋出</h3>
                  <p className="admin-dashboard-note">特碼只能在六個正選號均已上鏈揭露、承諾值一致後申請。申請人不能核准自己的申請；核准後五分鐘內由專用 Worker 單次取用，管理介面不會取得明文。</p>
                  {round.release_request_status && <p className="admin-module-state partial">最新申請：{round.release_request_status}{round.release_expires_at ? " · 到期 " + new Date(round.release_expires_at).toLocaleString("zh-TW", { timeZone: "Asia/Taipei" }) : ""}</p>}
                  {round.can_approve_release_request && round.release_request_id && (
                    <div className="admin-clue-actions">
                      <button type="button" className="admin-small-button" disabled={releaseBusy === round.release_request_id} onClick={() => void decideManualRelease(round.release_request_id!, "approve")}>獨立核准</button>
                      <button type="button" className="admin-small-button" disabled={releaseBusy === round.release_request_id} onClick={() => void decideManualRelease(round.release_request_id!, "reject")}>拒絕申請</button>
                    </div>
                  )}
                  {round.can_request_release && round.draw_state === "six_revealed" && (!round.release_request_status || ["expired", "rejected"].includes(round.release_request_status)) && (
                    <>
                      <label>申請釋出原因（10–500 字）
                        <textarea rows={2} maxLength={500} value={releaseReasons[round.id] ?? ""} onChange={(event) => setReleaseReasons((current) => ({ ...current, [round.id]: event.target.value }))} />
                      </label>
                      <button type="button" className="admin-small-button" disabled={releaseBusy === round.id} onClick={() => void requestManualRelease(round.id)}>送出雙人覆核申請</button>
                    </>
                  )}
                  {round.release_request_status === "approved" && <p className="admin-dashboard-note">已核准（五分鐘有效）。鏈上特碼揭露執行器尚未串接，因此目前不會自動解密或公開。</p>}
                  {round.release_request_status === "consumed" && <p className="admin-dashboard-note">專用 Worker 已安全取用核准的特碼資料，等待正式鏈上揭露流程。</p>}
                </div>
              )}
              {!round.manual_special_submitted && (ownerManualPage ? (
                <div className="admin-inline-form">
                  <h3>Owner 專屬人工特碼輸入（PGP）</h3>
                  <p className="admin-dashboard-note">每期人工特碼只能由 Owner 提交；輸入後先在瀏覽器以唯一簽名者私鑰簽署，再以平台 PGP 公鑰加密。</p>
                  <button type="button" className="admin-small-button"
                    disabled={!round.can_submit_manual || !["draft", "published"].includes(round.status) || !round.draw_at || new Date(round.draw_at).getTime() <= Date.now() || ["processing", "generated"].includes(round.fallback_status ?? "")}
                    onClick={() => setExpandedManualRound(current => current === round.id ? null : round.id)}>
                    {expandedManualRound === round.id ? "收起人工特碼輸入" : "輸入人工特碼"}
                  </button>
                  {(!round.can_submit_manual || !["draft", "published"].includes(round.status) || !round.draw_at || new Date(round.draw_at).getTime() <= Date.now() || ["processing", "generated"].includes(round.fallback_status ?? "")) && (
                    <p className="admin-dashboard-note">
                      {!round.can_submit_manual ? "此管理帳戶不是唯一 Owner；只有 Owner 可以輸入並提交人工特碼。"
                         : !["draft", "published"].includes(round.status) ? "此獎期狀態不允許提交人工特碼。"
                        : !round.draw_at ? "此獎期尚未設定正式開獎時間。"
                         : new Date(round.draw_at).getTime() <= Date.now() ? "此獎期已到開獎時間，不能再提交人工特碼。"
                        : "自動備援已鎖定或完成此獎期，不能再提交人工特碼。"}
                    </p>
                  )}
                  {expandedManualRound === round.id && round.can_submit_manual && ["draft", "published"].includes(round.status) && !!round.draw_at && new Date(round.draw_at).getTime() > Date.now() && !["processing", "generated"].includes(round.fallback_status ?? "") && (
                    <>
                  <h3>人工提交特碼</h3>
                  <div className="admin-form-grid">
                    <label>特碼（1–49）<input type="number" min={1} max={49} step={1} value={manualNumbers[round.id] ?? ""}
                      onChange={(event) => setManualNumbers(current => ({ ...current, [round.id]: event.target.value }))}
                      disabled={submittingRound === round.id} inputMode="numeric" /></label>
                    <label className="wide">Owner TOTP 驗證碼（6 位數）
                      <input inputMode="numeric" autoComplete="one-time-code" value={manualMfaCode} onChange={event => setManualMfaCode(event.target.value.replace(/[^0-9]/g, "").slice(0, 6))} disabled={submittingRound === round.id} placeholder="輸入 Owner 驗證器 App 的 6 位數代碼" /></label>
                    <label className="wide">唯一簽名者 PGP 私鑰（僅在本機瀏覽器使用）
                      <textarea rows={4} value={manualPrivateKey} onChange={event => setManualPrivateKey(event.target.value)}
                        autoComplete="off" spellCheck={false} placeholder="-----BEGIN PGP PRIVATE KEY BLOCK-----" disabled={submittingRound === round.id} /></label>
                    <label className="wide">PGP 私鑰密碼（若私鑰有設定）
                      <input type="password" value={manualPassphrase} onChange={event => setManualPassphrase(event.target.value)}
                        autoComplete="off" disabled={submittingRound === round.id} /></label>
                  </div>
                  <button type="button" className="admin-small-button" disabled={submittingRound === round.id || !signerConfig?.ready || !/^\d{6}$/.test(manualMfaCode)}
                    onClick={() => void submitManualSpecial(round.id)}>{submittingRound === round.id ? "PGP 驗證及加密提交中…" : "PGP 簽名並加密提交"}</button>
                  <p className="admin-dashboard-note">唯一簽名者：{signerConfig?.fingerprint ?? "尚未註冊"}。PGP 狀態：{signerConfig?.ready ? "已就緒" : signerConfig?.reason === "PLATFORM_ENVELOPE_ENCRYPTION_NOT_CONFIGURED" ? "尚未配置免費主金鑰" : signerConfig?.reason === "SINGLE_SIGNER_NOT_ENROLLED" ? "尚未註冊唯一簽名者" : "尚未完成平台 PGP 金鑰設定"}。私鑰只在本機簽名；特碼使用平台 PGP 公鑰加密傳送，後端驗證後再由 Render Secret 主金鑰包裝保管。
                    {!signerConfig?.ready ? " PGP 簽名者或平台加密金鑰尚未完成配置，提交功能暫不可用。" : ""}</p>
                    </>
                  )}
                </div>
              ) : isVerifiedOwner ? <p className="admin-dashboard-note"><Link href="/admin/owner/manual-special">前往 Owner 專屬人工特碼輸入 ↗</Link></p> : <p className="admin-dashboard-note">人工特碼輸入權限僅限唯一已驗證 Owner。</p>)}
            </article>
          ))}
        </div>
      </section>
      <section className="admin-dashboard-panel">
        <div className="admin-dashboard-head"><div><span className="admin-card-kicker">AUTOMATIC FALLBACK</span><h2>備援策略</h2></div><span className={settings?.enabled ? "admin-status-chip admin-status-enabled" : "admin-status-chip"}>{settings?.enabled ? "已啟用" : "已停用"}</span></div>
        {loading && <div className="admin-dashboard-message">正在讀取備援設定…</div>}
        {settings && (
          <>
            <div className="admin-fallback-summary">
              <div><span>觸發時間</span><b>{String(settings.trigger_hour).padStart(2,"0")}:{String(settings.trigger_minute).padStart(2,"0")}</b></div>
              <div><span>時區</span><b>{settings.timezone}</b></div>
              <div><span>最近執行</span><b>{settings.latest_status ?? "尚無紀錄"}</b></div>
              <div><span>Worker 健康</span><b>{settings.worker_ready ? "正常" : settings.worker_status ?? "未回報"}</b></div>
            </div>
            {settings.latest_failure && <p className="admin-form-error">最近一次錯誤：{settings.latest_failure}</p>}
            {settings.worker_reason && <p className="admin-dashboard-note">Worker 狀態說明：{settings.worker_reason}{settings.worker_last_seen_at ? " · 最後回報 " + new Date(settings.worker_last_seen_at).toLocaleString("zh-TW", { timeZone: "Asia/Taipei" }) : ""}</p>}
            {ownerFallbackPage && !isVerifiedOwner && <div className="admin-dashboard-message">目前帳戶不是已驗證的唯一 Owner，無權管理或啟用特碼自動備援。</div>}
            {ownerFallbackPage && isVerifiedOwner && (
            <>
            <div className="admin-inline-form">
              <h3>自動備援開關</h3>
              <p className="admin-dashboard-note">若當期未在預定時間前提交人工特碼，獨立 Worker 才能啟動備援。AI 分析僅提供線索權重，最終選號使用密碼學安全隨機源；未揭曉特碼與解密金鑰不得進入公開鏈上資料。</p>
              <label>Owner TOTP 驗證碼（6 位數）
                <input inputMode="numeric" autoComplete="one-time-code" value={fallbackMfaCode} onChange={event => setFallbackMfaCode(event.target.value.replace(/[^0-9]/g, "").slice(0, 6))} placeholder="輸入 Owner 驗證器 App 的 6 位數代碼" disabled={saving} />
              </label>
              <button type="button" className={settings.enabled ? "admin-fallback-toggle enabled" : "admin-fallback-toggle"} disabled={saving || !/^\\d{6}$/.test(fallbackMfaCode)} onClick={() => void setEnabled(!settings.enabled)}>
                {saving ? "更新中…" : settings.enabled ? "停用自動備援" : "啟用自動備援"}
              </button>
            </div>
            <div className="admin-fallback-warning"><b>部署狀態提醒</b><p>此頁顯示資料庫設定與 Worker 心跳。啟用前必須有 45 秒內的健康回報、Render Secret 加解密探測成功、持續運行的 Worker、監控與失敗告警；任一條件不符，API 會拒絕啟用。</p></div>
            </>
            )}
            {settings.updated_at && <p className="admin-dashboard-updated">最後更新：{new Date(settings.updated_at).toLocaleString("zh-TW", { timeZone: "Asia/Taipei" })}</p>}
          </>
        )}
      </section>
      {error && <div className="admin-dashboard-message admin-form-error" role="alert">{error}</div>}
      {notice && <div className="admin-dashboard-message admin-form-message" role="status">{notice}</div>}
      <footer className="admin-footer"><span>TAIWAN LOTTO · ADMIN CONSOLE</span><Link href="/admin/dashboard">返回營運總覽 ↗</Link><span>設定變更會寫入審計紀錄</span></footer>
    </main>
  );
}
