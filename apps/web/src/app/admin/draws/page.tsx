"use client";

import "../login/admin.css";
import Link from "next/link";
import AdminLogoutButton from "../admin-logout-button";
import { useCallback, useEffect, useState } from "react";
import * as openpgp from "openpgp";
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
  releaseVersion?: number;
  correctionPending?: boolean;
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
  const [manualRound, setManualRound] = useState("");
  const [manualDate, setManualDate] = useState("");
  const [manualSupersedesVersion, setManualSupersedesVersion] = useState("");
  const [manualCorrectionReason, setManualCorrectionReason] = useState("");
  const [manualMainNumbers, setManualMainNumbers] = useState<string[]>(["", "", "", "", "", ""]);
  const [manualSpecialNumber, setManualSpecialNumber] = useState("");
  const [ownerPrivateKeyFile, setOwnerPrivateKeyFile] = useState<File | null>(null);
  const [ownerPassphrase, setOwnerPassphrase] = useState("");
  const [generatingManifest, setGeneratingManifest] = useState(false);
  const [prizeRule, setPrizeRule] = useState<any>(null);
  const [firstPrizeMultiplier, setFirstPrizeMultiplier] = useState("");
  const [secondPrizeMultiplier, setSecondPrizeMultiplier] = useState("");
  const [savingPrizeRules, setSavingPrizeRules] = useState(false);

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
    const [data, rules] = await Promise.all([
      request("/api/v1/admin/draws"),
      request("/api/v1/admin/prize-rules")
    ]);
    setDraws((data.draws ?? []) as Draw[]);
    setPrizeRule(rules.current || rules.latest || null);
  }, [request]);

  useEffect(() => {
    let active = true;
    Promise.all([request("/api/v1/admin/draws"), request("/api/v1/admin/prize-rules")]).then(([data, rules]) => {
      if (active) {
        setDraws((data.draws ?? []) as Draw[]);
        setPrizeRule(rules.current || rules.latest || null);
      }
    }).catch(reason => {
      if (active) setError(reason instanceof Error ? reason.message : "無法讀取開獎 API");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [request]);

  function canonicalJson(value: unknown): string {
    if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
    if (value && typeof value === "object") {
      return "{" + Object.keys(value as Record<string, unknown>).sort()
        .map(key => JSON.stringify(key) + ":" + canonicalJson((value as Record<string, unknown>)[key])).join(",") + "}";
    }
    return JSON.stringify(value) ?? "null";
  }

  function bytesToBase64(bytes: Uint8Array): string {
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
  }

  // Copy into a fresh ArrayBuffer so WebCrypto never receives a BufferSource
  // backed by a potentially shared/offset ArrayBufferLike view.
  function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return copy.buffer;
  }

  function bytesToHex(bytes: Uint8Array): string {
    return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  }

  async function generateEncryptedManifest() {
    setGeneratingManifest(true);
    setError("");
    setNotice("");
    let rawContentKey: Uint8Array | null = null;
    try {
      const round = manualRound.trim();
      if (!/^\d{1,32}$/.test(round) || BigInt(round) <= BigInt(0)) throw new Error("請輸入有效的正整數期號。");
      if (!manualDate) throw new Error("請選擇開獎日期。");
      const mainNumbers = manualMainNumbers.map(value => Number(value));
      const specialNumber = Number(manualSpecialNumber);
      const allNumbers = [...mainNumbers, specialNumber];
      if (mainNumbers.length !== 6 || mainNumbers.some(value => !Number.isInteger(value) || value < 1 || value > 49) ||
          !Number.isInteger(specialNumber) || specialNumber < 1 || specialNumber > 49 ||
          new Set(allNumbers).size !== 7) {
        throw new Error("必須輸入六個互不重複的平码，以及一個與平码不同的特码（01–49）。");
      }
      if (!ownerPrivateKeyFile) throw new Error("請選擇 OWNER 的 PGP 私鑰檔。");
      const keyFile = ownerPrivateKeyFile;
      const releaseAt = new Date(manualDate + "T21:00:00+08:00").toISOString();
      if (Date.parse(releaseAt) <= Date.now()) throw new Error("開獎日期與時間必須是未來的台北時間 21:00。");

      const nonceBytes = crypto.getRandomValues(new Uint8Array(32));
      const nonce = bytesToHex(nonceBytes);
      const supersedesVersion = manualSupersedesVersion.trim() ? Number(manualSupersedesVersion) : null;
      if (supersedesVersion !== null && (!Number.isInteger(supersedesVersion) || supersedesVersion < 1)) {
        throw new Error("更正時必須輸入有效的目前正式版本號。");
      }
      if (supersedesVersion !== null && manualCorrectionReason.trim().length < 8) {
        throw new Error("更正原因至少需要 8 個字元。");
      }
      const releaseVersion = supersedesVersion === null ? 1 : supersedesVersion + 1;
      const payload = { round, mainNumbers, specialNumber, nonce };
      const commitmentPayload = { project: "LUCKYCHAIN-PLAN-B", ...payload };
      const commitmentDigest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalJson(commitmentPayload))));
      const commitment = bytesToHex(commitmentDigest);

      const keyResponse = await fetch("/api/v1/draws/encryption-key", { cache: "no-store" });
      const keyData = await keyResponse.json().catch(() => ({}));
      if (!keyResponse.ok || typeof keyData.publicKeyPem !== "string") {
        throw new Error(keyData.error || "無法取得开奖加密公鑰，請確認 SoftHSM 服務設定。");
      }
      const pemBody = keyData.publicKeyPem.replace(/-----BEGIN PUBLIC KEY-----|-----END PUBLIC KEY-----|\s/g, "");
      const publicKeyBytes = Uint8Array.from(atob(pemBody), character => character.charCodeAt(0));
      const publicKeyBuffer = toArrayBuffer(publicKeyBytes);
      const rsaPublicKey = await crypto.subtle.importKey(
        "spki", publicKeyBuffer, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]
      );

      rawContentKey = crypto.getRandomValues(new Uint8Array(32));
      const aesKey = await crypto.subtle.importKey("raw", toArrayBuffer(rawContentKey), { name: "AES-GCM" }, false, ["encrypt"]);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const encryptedPayload = new Uint8Array(await crypto.subtle.encrypt(
        { name: "AES-GCM", iv: toArrayBuffer(iv) }, aesKey, new TextEncoder().encode(canonicalJson(payload))
      ));
      const tag = encryptedPayload.slice(encryptedPayload.length - 16);
      const ciphertext = encryptedPayload.slice(0, encryptedPayload.length - 16);
      const wrappedKey = new Uint8Array(await crypto.subtle.encrypt({ name: "RSA-OAEP" }, rsaPublicKey, toArrayBuffer(rawContentKey)));

      const unsignedManifest = {
        schema: "planb.draw.v1",
        project: "LUCKYCHAIN-PLAN-B",
        round,
        releaseVersion,
        supersedesVersion,
        releaseAt,
        commitment: { algorithm: "SHA-256", value: commitment },
        envelope: {
          algorithm: "RSA-OAEP-256+A256GCM",
          wrappedKey: bytesToBase64(wrappedKey),
          iv: bytesToBase64(iv),
          tag: bytesToBase64(tag),
          ciphertext: bytesToBase64(ciphertext)
        }
      };
      const privateKey = await openpgp.readPrivateKey({ armoredKey: await keyFile.text() });
      const signingKey = await openpgp.decryptKey({ privateKey, passphrase: ownerPassphrase });
      const message = await openpgp.createMessage({ text: canonicalJson(unsignedManifest) });
      const armoredSignature = await openpgp.sign({ message, signingKeys: signingKey, detached: true });
      const manifest = {
        ...unsignedManifest,
        signature: { algorithm: "OpenPGP-detached", armored: armoredSignature }
      };
      setManifestText(JSON.stringify(manifest, null, 2));
      setFileName("browser-generated-signed-encrypted-manifest.json");
      setRound(round);
      setReleaseAt(releaseAt);
      setCommitment(commitment);
      setNotice((supersedesVersion === null ? "初始開獎版本" : "更正版本 V" + releaseVersion + "（取代 V" + supersedesVersion + "）") +
        "已在本機完成隨機數、AES-GCM 加密、RSA-OAEP 封裝及 OWNER PGP 簽名。明文號碼、私鑰與密碼沒有傳送到伺服器；請再核對期號與時間後提交加密檔。");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "本機產生加密開獎檔失敗");
    } finally {
      rawContentKey?.fill(0);
      setOwnerPassphrase("");
      setOwnerPrivateKeyFile(null);
      setGeneratingManifest(false);
    }
  }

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

  async function savePrizeRules(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingPrizeRules(true);
    setError("");
    setNotice("");
    try {
      const data = await request("/api/v1/admin/prize-rules", {
        method: "POST",
        body: JSON.stringify({
          firstPrizeMultiplier: firstPrizeMultiplier.trim(),
          secondPrizeMultiplier: secondPrizeMultiplier.trim()
        })
      });
      setPrizeRule(data.rule || null);
      setNotice(data.message || "新的奖金规则版本已保存。");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "保存奖金规则失败");
    } finally {
      setSavingPrizeRules(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      const manifest = JSON.parse(manifestText);
      const correctionFromVersion = Number(manifest.supersedesVersion || 0);
      const endpoint = correctionFromVersion > 0
        ? "/api/v1/admin/draws/" + encodeURIComponent(String(manifest.round)) + "/corrections"
        : "/api/v1/admin/draws";
      const data = await request(endpoint, {
        method: "POST",
        body: JSON.stringify({ manifest, reason: correctionFromVersion > 0 ? manualCorrectionReason.trim() : undefined })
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
      <Link href="/" className="admin-brand"><span className="admin-brand-mark">L</span><span>Luckychain<small>OPERATIONS CONSOLE</small></span></Link>
      <div className="admin-top-meta">SECURE DRAW RELEASE <span className="admin-preview-tag">SOFTHSM</span></div>
      <AdminLogoutButton />
    </header>

    <section className="admin-intro">
      <div className="admin-eyebrow">CONTROL ROOM / DRAW OPERATIONS</div>
      <h1>手動輸入開獎號碼</h1>
      <p>在離線環境準備六個平码與一個特码，產生 PGP 簽名、加密的開獎 manifest，再將加密檔輸入此模組。伺服器不接收明文號碼。</p>
    </section>

    <section className="admin-dashboard-panel">
      <div className="admin-dashboard-head"><div><span className="admin-card-kicker">IMMUTABLE PAYOUT RULES</span><h2>奖金倍率与注单快照</h2></div><span className="admin-status-chip">{prizeRule ? "规则 V" + prizeRule.version : "尚未设定"}</span></div>
      <p className="admin-dashboard-note">奖金计算采用「投注金额 × 对应中奖倍率」，按投注时生效的规则版本锁定。规则变更只影响之后购买的注单；旧注单仍使用原倍率。计算以 tBNB 最小单位进行，采用四舍五入到最小单位。当前规则：{prizeRule ? "一奖 × " + prizeRule.rulePayload.firstPrizeMultiplier + "；二奖 × " + prizeRule.rulePayload.secondPrizeMultiplier : "尚未配置。未配置前，持久化模式会暂停接受新投注。"} 奖金只记入测试网账本，不会自动向外部钱包转账。</p>
      <form className="admin-inline-form" onSubmit={savePrizeRules}>
        <div className="admin-form-grid">
          <label>一等奖倍率
            <input value={firstPrizeMultiplier} onChange={event => setFirstPrizeMultiplier(event.target.value)} inputMode="decimal" placeholder="请输入倍率，例如 10 或 10.5" required />
          </label>
          <label>二等奖倍率
            <input value={secondPrizeMultiplier} onChange={event => setSecondPrizeMultiplier(event.target.value)} inputMode="decimal" placeholder="请输入倍率，例如 3 或 3.5" required />
          </label>
        </div>
        <button className="admin-action-button" type="submit" disabled={savingPrizeRules || !firstPrizeMultiplier.trim() || !secondPrizeMultiplier.trim()}>
          {savingPrizeRules ? "保存中…" : "保存新奖金规则版本"}
        </button>
      </form>
    </section>

    <section className="admin-dashboard-panel">
      <div className="admin-dashboard-head"><div><span className="admin-card-kicker">LOCAL ENCRYPT & SIGN</span><h2>OWNER 本機輸入七個開獎號碼</h2></div><span className="admin-status-chip">PRIVATE KEY STAYS LOCAL</span></div>
      <p className="admin-dashboard-note">可直接在此輸入六個平码與一個特码。瀏覽器會在本機使用 SoftHSM 對應的公開加密金鑰加密，再使用 OWNER PGP 私鑰簽名。伺服器只收到密文與簽名，不會收到明文號碼、PGP 私鑰或私鑰密碼。</p>
      <div className="admin-inline-form">
        <div className="admin-form-grid">
          <label>期號
            <input value={manualRound} onChange={event => setManualRound(event.target.value)} inputMode="numeric" placeholder="例如 20261223001" />
          </label>
          <label>開獎日期（台北時間）
            <input type="date" value={manualDate} onChange={event => setManualDate(event.target.value)} />
          </label>
          <label>更正版本（非更正請留空）
            <input type="number" min="1" value={manualSupersedesVersion} onChange={event => setManualSupersedesVersion(event.target.value)} placeholder="例如 1，代表建立 V2" />
          </label>
          <label>更正原因（至少 8 字）
            <input value={manualCorrectionReason} onChange={event => setManualCorrectionReason(event.target.value)} placeholder="只在更正版本時填寫" />
          </label>
          {manualMainNumbers.map((value, index) => <label key={index}>平码 {index + 1}
            <input type="number" min="1" max="49" value={value} onChange={event => setManualMainNumbers(current => current.map((item, i) => i === index ? event.target.value : item))} placeholder="01–49" />
          </label>)}
          <label>特码
            <input type="number" min="1" max="49" value={manualSpecialNumber} onChange={event => setManualSpecialNumber(event.target.value)} placeholder="01–49" />
          </label>
          <label className="wide">OWNER PGP 私鑰檔（只在本機瀏覽器讀取）
            <input type="file" accept=".asc,.pgp,.gpg,.key,text/plain" onChange={event => setOwnerPrivateKeyFile(event.target.files?.[0] ?? null)} />
          </label>
          <label className="wide">PGP 私鑰密碼（只在本機使用）
            <input type="password" autoComplete="off" value={ownerPassphrase} onChange={event => setOwnerPassphrase(event.target.value)} placeholder="如私鑰沒有密碼可留空" />
          </label>
        </div>
        <p className="admin-dashboard-note">簽名完成後會自動填入下方的加密 manifest 欄位；正式提交前仍可檢視期號、台北時間與 Commitment。請勿在共用或不可信任的電腦操作。</p>
        <button className="admin-action-button" type="button" onClick={() => void generateEncryptedManifest()} disabled={generatingManifest || busy || !manualRound.trim() || !manualDate || !ownerPrivateKeyFile}>
          {generatingManifest ? "正在本機加密與簽名…" : "本機加密七個號碼並產生 OWNER 簽名檔"}
        </button>
      </div>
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
            {draw.status === "completed" && <small>正式版本：V{draw.releaseVersion || 1}{draw.correctionPending ? " · 更正版本排程中" : ""}</small>}
            {draw.status === "completed" && <button type="button" className="admin-action-button" onClick={() => {
              setManualRound(draw.round);
              setManualSupersedesVersion(String(draw.releaseVersion || 1));
              setManualDate("");
              setManualCorrectionReason("");
              setNotice("已選擇第 " + draw.round + " 期 V" + (draw.releaseVersion || 1) + "；請填寫更正日期、原因及新號碼。");
            }} disabled={Boolean(draw.correctionPending)}>建立更正版本</button>}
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
