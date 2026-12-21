"use client";
import "../../login/admin.css";
import Link from "next/link";
import AdminLogoutButton from "../../admin-logout-button";
import { useCallback, useEffect, useState } from "react";
import * as openpgp from "openpgp";
type Config = { ready: boolean; fingerprint: string | null; encryptionPublicKey: string | null; reason: string | null };
type OwnerAccess = { isOwner: boolean };
const apiBase = "";
export default function ManualSignerPage() {
  const [config,setConfig]=useState<Config|null>(null);
  const [ownerAccess,setOwnerAccess]=useState<OwnerAccess|null>(null);
  const [publicKey,setPublicKey]=useState("");
  const [ownerPrivateKey,setOwnerPrivateKey]=useState("");
  const [ownerPassphrase,setOwnerPassphrase]=useState("");
  const [oldPrivateKey,setOldPrivateKey]=useState("");
  const [passphrase,setPassphrase]=useState("");
  const [mfaCode,setMfaCode]=useState("");
  const [busy,setBusy]=useState(false); const [error,setError]=useState(""); const [notice,setNotice]=useState("");
  const request=useCallback(async(path:string,init?:RequestInit)=>{
    const response=await fetch(apiBase+path,{...init,credentials:"include",cache:"no-store",headers:{"Accept":"application/json",...(init?.body?{"Content-Type":"application/json"}:{}),...init?.headers}});
    const data=await response.json().catch(()=>({})) as Record<string,unknown>;
    if(!response.ok) throw new Error(Array.isArray(data.message)?data.message.join("；"):String(data.message??"API 請求失敗"));
    return data;
  },[]);
  const load=useCallback(async()=>{
    const [nextConfig, access] = await Promise.all([
      request("/api/v1/admin/manual-special-signer/config"),
      request("/api/v1/admin/manual-special-signer/access"),
    ]);
    setConfig(nextConfig as Config);
    setOwnerAccess(access as OwnerAccess);
  },[request]);
  useEffect(()=>{void load().catch(e=>setError(e instanceof Error?e.message:"無法讀取憑證狀態"));},[load]);
  async function verifyOwnerMfaStepUp() {
    const code = mfaCode.replace(/\s/g, "");
    if (!/^\d{6}$/.test(code)) throw new Error("請先輸入 Owner 驗證器 App 的 6 位數 TOTP。");
    const status = await request("/api/v1/admin/auth/mfa/status") as { factors?: Array<{ id: string; factor_kind: string; verified_at: string | null }> };
    const factor = status.factors?.find(item => item.factor_kind === "totp" && item.verified_at);
    if (!factor) throw new Error("Owner 尚未設定已驗證的 TOTP MFA，請先完成 MFA 綁定。");
    await request("/api/v1/admin/auth/mfa/verify", { method: "POST", body: JSON.stringify({ factorId: factor.id, code }) });
  }

  async function enroll(){setBusy(true);setError("");setNotice("");try{
    await verifyOwnerMfaStepUp();
    const ownerPublic = await openpgp.readKey({armoredKey:publicKey.trim()});
    const parsedPrivate = await openpgp.readPrivateKey({armoredKey:ownerPrivateKey.trim()});
    const ownerPrivate = parsedPrivate.isDecrypted() ? parsedPrivate : await openpgp.decryptKey({privateKey:parsedPrivate,passphrase:ownerPassphrase});
    const fingerprint = ownerPublic.getFingerprint().toUpperCase();
    if (ownerPrivate.getFingerprint().toUpperCase() !== fingerprint) throw new Error("你提供的 PGP 私鑰與公鑰並不配對。");
    const challenge = await request("/api/v1/admin/manual-special-signer/key/enrollment-challenge",{method:"POST"}) as {challengeId:string;nonce:string};
    const proofText = ["LUCKYCHAIN-OWNER-KEY-ENROLL",challenge.challengeId,challenge.nonce,fingerprint].join(String.fromCharCode(10));
    const proof = await openpgp.sign({message:await openpgp.createCleartextMessage({text:proofText}),signingKeys:ownerPrivate});
    const result=await request("/api/v1/admin/manual-special-signer/key",{method:"POST",body:JSON.stringify({publicKeyArmored:publicKey,challengeId:challenge.challengeId,nonce:challenge.nonce,proof})});
    setNotice("已驗證 Owner 私鑰持有權並註冊唯一 PGP 公鑰。Fingerprint："+String(result.fingerprint));setPublicKey("");setOwnerPrivateKey("");setOwnerPassphrase("");setMfaCode("");await load();
  }catch(e){setError(e instanceof Error?e.message:"公鑰註冊失敗");}finally{setBusy(false);}}
  async function rotate(){setBusy(true);setError("");setNotice("");try{
    await verifyOwnerMfaStepUp();
    const newKey=await openpgp.readKey({armoredKey:publicKey.trim()});const fingerprint=newKey.getFingerprint().toUpperCase();
    const challenge=await request("/api/v1/admin/manual-special-signer/rotation-challenge",{method:"POST"}) as {challengeId:string;nonce:string};
    const parsed=await openpgp.readPrivateKey({armoredKey:oldPrivateKey.trim()});
    const signingKey=parsed.isDecrypted()?parsed:await openpgp.decryptKey({privateKey:parsed,passphrase});
    const proofText="LUCKYCHAIN-MANUAL-SIGNER-ROTATE\\n"+challenge.challengeId+"\\n"+challenge.nonce+"\\n"+fingerprint;
    const proof=await openpgp.sign({message:await openpgp.createCleartextMessage({text:proofText}),signingKeys:signingKey});
    const result=await request("/api/v1/admin/manual-special-signer/key/rotate",{method:"POST",body:JSON.stringify({publicKeyArmored:publicKey,challengeId:challenge.challengeId,nonce:challenge.nonce,rotationProof:proof})});
    setNotice("唯一簽名公鑰已輪替。新 Fingerprint："+String(result.fingerprint));setPublicKey("");setOldPrivateKey("");setPassphrase("");setMfaCode("");await load();
  }catch(e){setError(e instanceof Error?e.message:"公鑰輪替失敗");}finally{setBusy(false);}}

  async function recoverWithMfa(){setBusy(true);setError("");setNotice("");try{
    await verifyOwnerMfaStepUp();
    const result=await request("/api/v1/admin/manual-special-signer/key/recover",{method:"POST",body:JSON.stringify({publicKeyArmored:publicKey})});
    setNotice("已透過最高權限 MFA 緊急輪替唯一簽名公鑰。新 Fingerprint："+String(result.fingerprint));setPublicKey("");setMfaCode("");await load();
  }catch(e){setError(e instanceof Error?e.message:"MFA 緊急輪替失敗");}finally{setBusy(false);}}

  return <main className="admin-shell"><div className="admin-backdrop"/>
    <header className="admin-topbar"><Link href="/" className="admin-brand"><span className="admin-brand-mark">台</span><span>台灣六合彩<small>OPERATIONS CONSOLE</small></span></Link><div className="admin-top-meta">SINGLE PGP SIGNER</div><div className="admin-top-actions"><Link href="/admin/special-fallback" className="admin-top-back-button">返回特碼管理</Link><AdminLogoutButton/></div></header>
    <section className="admin-intro"><div className="admin-eyebrow">CONTROL ROOM / CRYPTOGRAPHIC AUTHORITY</div><h1>唯一人工特碼簽名者</h1><p>全平台只允許一個有效 PGP Fingerprint。只有唯一 Owner 可以首次註冊；後續可由舊私鑰簽署輪替，或在私鑰遺失時使用最高權限 MFA 緊急恢復。</p></section>
    <section className="admin-dashboard-panel"><div className="admin-dashboard-head"><div><span className="admin-card-kicker">SINGLE SIGNER REGISTRY</span><h2>簽名憑證狀態</h2></div><span className="admin-status-chip">{config?.fingerprint?"已註冊唯一簽名者":"尚未註冊"}</span></div>
      <p className="admin-dashboard-note">目前 Fingerprint：{config?.fingerprint??"無"}</p><p className="admin-dashboard-note">平台 PGP 加密：{config?.encryptionPublicKey?"已配置":"尚未配置平台 PGP 公私鑰對"}</p><p className="admin-dashboard-note">提交狀態：{config?.ready?"已具備簽名與加密配置":"尚未就緒；未完成配置前不接受人工特碼提交"}</p>
      {!ownerAccess && <div className="admin-dashboard-message">正在核對目前管理員 Session 與 Owner 權限…</div>}
      {ownerAccess && !ownerAccess.isOwner && <div className="admin-dashboard-message">目前登入帳戶沒有 Owner 最高權限，因此不能註冊、輪替或恢復 PGP 簽名公鑰。請登出後使用已驗證的唯一 Owner 帳戶登入；一般管理員權限不會自動升級。</div>}
       {ownerAccess?.isOwner && (!config?.fingerprint
         ? <div className="admin-inline-form"><h3>首次註冊（僅 Owner）</h3><label>Owner 本人的 PGP 公鑰<textarea rows={7} value={publicKey} onChange={e=>setPublicKey(e.target.value)} spellCheck={false} placeholder="-----BEGIN PGP PUBLIC KEY BLOCK-----"/></label><label>配對的 Owner PGP 私鑰（只在本機瀏覽器簽署，不會上傳）<textarea rows={7} value={ownerPrivateKey} onChange={e=>setOwnerPrivateKey(e.target.value)} spellCheck={false} autoComplete="off" placeholder="-----BEGIN PGP PRIVATE KEY BLOCK-----"/></label><label>Owner 私鑰密碼（若有）<input type="password" value={ownerPassphrase} onChange={e=>setOwnerPassphrase(e.target.value)} autoComplete="off"/></label><label>Owner TOTP 驗證碼（6 位數）<input inputMode="numeric" autoComplete="one-time-code" value={mfaCode} onChange={e=>setMfaCode(e.target.value.replace(/[^0-9]/g,"").slice(0,6))} placeholder="輸入 Owner 驗證器 App 的 6 位數代碼"/></label><button type="button" className="admin-action-button" disabled={busy||!publicKey.trim()||!ownerPrivateKey.trim()||!/^\d{6}$/.test(mfaCode)} onClick={()=>void enroll()}>{busy?"註冊中…":"驗證 MFA 並註冊唯一 PGP 公鑰"}</button><p className="admin-dashboard-note">系統要求 Owner 使用與公鑰配對的私鑰，在瀏覽器本機簽署一次性註冊挑戰。私鑰及密碼不會傳送至伺服器；資料庫只保存唯一公鑰及其 Fingerprint。</p></div>
         : <div className="admin-inline-form"><h3>輪替唯一簽名公鑰</h3><label>新 PGP 公鑰<textarea rows={8} value={publicKey} onChange={e=>setPublicKey(e.target.value)} spellCheck={false} placeholder="-----BEGIN PGP PUBLIC KEY BLOCK-----"/></label><label>目前有效的 PGP 私鑰<textarea rows={6} value={oldPrivateKey} onChange={e=>setOldPrivateKey(e.target.value)} spellCheck={false} autoComplete="off" placeholder="-----BEGIN PGP PRIVATE KEY BLOCK-----"/></label><label>目前私鑰密碼（若有）<input type="password" value={passphrase} onChange={e=>setPassphrase(e.target.value)} autoComplete="off"/></label><label>Owner TOTP 驗證碼（6 位數）<input inputMode="numeric" autoComplete="one-time-code" value={mfaCode} onChange={e=>setMfaCode(e.target.value.replace(/[^0-9]/g,"").slice(0,6))} placeholder="輸入 Owner 驗證器 App 的 6 位數代碼"/></label><button type="button" className="admin-action-button" disabled={busy||!publicKey.trim()||!oldPrivateKey.trim()||!/^\d{6}$/.test(mfaCode)} onClick={()=>void rotate()}>{busy?"驗證輪替授權中…":"驗證 MFA、舊私鑰並輪替公鑰"}</button><p className="admin-dashboard-note">一般輪替會驗證舊私鑰簽名；舊公鑰會保留在歷史紀錄，不會同時存在兩把有效公鑰。</p><div className="admin-divider"/><h3>緊急恢復輪替（舊私鑰遺失時）</h3><label>Owner MFA 驗證碼（6 位數）<input inputMode="numeric" autoComplete="one-time-code" value={mfaCode} onChange={e=>setMfaCode(e.target.value.replace(/[^0-9]/g,"").slice(0,6))} placeholder="輸入驗證器 App 的 6 位數代碼"/></label><button type="button" className="admin-action-button" disabled={busy||!publicKey.trim()||!/^\d{6}$/.test(mfaCode)} onClick={()=>void recoverWithMfa()}>{busy?"MFA 授權與輪替中…":"由唯一 Owner MFA 授權緊急輪替"}</button><p className="admin-dashboard-note">此路徑要求唯一已驗證 Owner 重新輸入 TOTP；MFA 授權限 5 分鐘內使用一次，成功後立即消耗。若 Owner 身分不唯一或 MFA 未通過，系統拒絕輪替。私鑰不會傳送到伺服器。</p></div>)}</section>{error&&<div className="admin-dashboard-message admin-form-error" role="alert">{error}</div>}{notice&&<div className="admin-dashboard-message admin-form-message" role="status">{notice}</div>}
    <footer className="admin-footer"><span>TAIWAN LOTTO · ADMIN CONSOLE</span><Link href="/admin/dashboard">營運總覽</Link><span>憑證異動寫入審計紀錄</span></footer></main>;
}
