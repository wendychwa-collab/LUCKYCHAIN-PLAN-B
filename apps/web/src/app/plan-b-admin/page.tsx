"use client";

import { useEffect, useState } from "react";
import * as openpgp from "openpgp";

const API = process.env.NEXT_PUBLIC_PLAN_B_API_URL || "http://localhost:4000";
const inputStyle: React.CSSProperties = { padding: "12px 14px", border: "1px solid #bcae8b", borderRadius: 8, background: "#fffdf8", color: "#241f18", width: "100%" };

type DrawPayload = { round: string; mainNumbers: number[]; specialNumber: number };

export default function PlanBAdminPage() {
  const [brand,setBrand]=useState("LUCKYCHAIN");
  const [publicKey,setPublicKey]=useState("");
  const [ciphertext,setCiphertext]=useState("");
  const [privateKey,setPrivateKey]=useState("");
  const [passphrase,setPassphrase]=useState("");
  const [round,setRound]=useState("");
  const [main,setMain]=useState("");
  const [special,setSpecial]=useState("");
  const [scheduledAt,setScheduledAt]=useState("");
  const [drawTime,setDrawTime]=useState("21:00");
  const [status,setStatus]=useState("");
  const [busy,setBusy]=useState(false);
  const [records,setRecords]=useState<any[]>([]);
  const [decrypted,setDecrypted]=useState(false);

  async function refresh(){
    try {
      const [s,d]=await Promise.all([fetch(API+"/api/settings",{cache:"no-store"}),fetch(API+"/api/draws",{cache:"no-store"})]);
      if(s.ok){const v=await s.json();setBrand(v.brandName||"LUCKYCHAIN");setPublicKey(v.pgpPublicKey||"");setDrawTime(v.drawTime||"21:00");}
      if(d.ok)setRecords(await d.json());
    } catch { setStatus("后台 API 尚未连接。"); }
  }
  useEffect(()=>{void refresh();},[]);

  async function saveSettings(){
    setBusy(true);
    try {
      const r=await fetch(API+"/api/settings",{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({brandName:brand,pgpPublicKey:publicKey,drawTime})});
      const data=await r.json();if(!r.ok)throw new Error(data.error);
      setStatus("品牌、PGP 公钥及每日开奖时间已保存。");
    } catch(e:any){setStatus(e.message||"保存失败");} finally{setBusy(false);}
  }

  async function decryptNumbers(){
    setBusy(true);setStatus("");setDecrypted(false);
    try {
      if(!privateKey.trim()||!ciphertext.trim())throw new Error("请先粘贴 PGP 私钥及加密号码密文。");
      const privateKeyObj=await openpgp.readPrivateKey({armoredKey:privateKey.trim()});
      if(!publicKey.trim())throw new Error("请先在基本设置中保存对应的 PGP 公钥。");
      const savedPublicKey=await openpgp.readKey({armoredKey:publicKey.trim()});
      if(savedPublicKey.getFingerprint()!==privateKeyObj.toPublic().getFingerprint())throw new Error("当前私钥与后台保存的 PGP 公钥不是同一组密钥。");
      const unlockedKey=privateKeyObj.isDecrypted()?privateKeyObj:await openpgp.decryptKey({privateKey:privateKeyObj,passphrase});
      const message=await openpgp.readMessage({armoredMessage:ciphertext.trim()});
      const result=await openpgp.decrypt({message,decryptionKeys:unlockedKey});
      const payload=JSON.parse(String(result.data)) as DrawPayload;
      if(!payload.round||!Array.isArray(payload.mainNumbers)||payload.mainNumbers.length!==6||payload.specialNumber===undefined)throw new Error("解密成功，但内容格式不正确。请使用规定 JSON 格式。");
      const nums=[...payload.mainNumbers.map(Number),Number(payload.specialNumber)];
      if(nums.some(n=>!Number.isInteger(n)||n<1||n>49)||new Set(nums).size!==7)throw new Error("解密号码无效：必须是 1–49 的七个不同号码。");
      setRound(String(payload.round));setMain(payload.mainNumbers.join(", "));setSpecial(String(payload.specialNumber));setDecrypted(true);
      setStatus("PGP 解密成功。号码只在你的浏览器本机解密；私钥和密码不会发送到后台。请核对号码并安排开奖时间。");
    } catch(e:any){setStatus("PGP 解密失败："+(e.message||"请检查密文、私钥及密码"));} finally{setBusy(false);}
  }

  async function createSchedule(){
    setBusy(true);setStatus("");
    try{
      if(!decrypted)throw new Error("请先完成 PGP 解密，确认号码后才能建立开奖计划。");
      if(!scheduledAt)throw new Error("请选择开奖日期与时间。");
      const parts=scheduledAt.match(/^(\\d{4})-(\\d{2})-(\\d{2})T(\\d{2}):(\\d{2})$/);
      if(!parts)throw new Error("开奖时间格式无效。");
      const [,yy,mm,dd,hh,mi]=parts;
      const date=new Date(Date.UTC(Number(yy),Number(mm)-1,Number(dd),Number(hh)-8,Number(mi)));
      const r=await fetch(API+"/api/draws",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({round,mainNumbers:main.split(/[,，\s]+/).filter(Boolean).map(Number),specialNumber:Number(special),scheduledAt:date.toISOString()})});
      const data=await r.json();if(!r.ok)throw new Error(data.error);
      setStatus("开奖计划已建立。前端开奖机将在设定时间自动启动，并按这组号码逐颗揭晓。");
      setCiphertext("");setPrivateKey("");setPassphrase("");setDecrypted(false);setRound("");setMain("");setSpecial("");setScheduledAt("");
      await refresh();
    }catch(e:any){setStatus(e.message||"建立开奖计划失败");}finally{setBusy(false);}
  }

  return <main style={{minHeight:"100vh",background:"#f2eee4",color:"#292319",padding:"40px 20px",fontFamily:"Arial,sans-serif"}}>
    <section style={{maxWidth:900,margin:"0 auto"}}>
      <a href="/" style={{color:"#806b42"}}>← 返回网站首页</a>
      <p style={{letterSpacing:4,color:"#987b45",marginTop:28}}>LUCKYCHAIN · PLAN B TEST CONSOLE</p>
      <h1 style={{fontSize:34,margin:"8px 0"}}>OWNER 手动开奖后台</h1>
      <p style={{color:"#70695d"}}>免费测试版 · 不连接区块链 · 不需要钱包签名或 Remix。</p>

      <section style={{background:"#fffaf0",padding:24,borderRadius:14,border:"1px solid #d7c9a8",marginTop:24}}>
        <h2>基本设置</h2>
        <label>网站品牌名称</label><input style={inputStyle} value={brand} maxLength={48} onChange={e=>setBrand(e.target.value)} />
        <label style={{display:"block",marginTop:16}}>每日开奖时间（GMT+8）</label><input type="time" style={{...inputStyle,maxWidth:220}} value={drawTime} onChange={e=>setDrawTime(e.target.value)}/>
        <label style={{display:"block",marginTop:16}}>PGP 公钥（Armored Public Key）</label>
        <textarea style={{...inputStyle,minHeight:150,fontFamily:"monospace"}} value={publicKey} onChange={e=>setPublicKey(e.target.value)} placeholder="-----BEGIN PGP PUBLIC KEY BLOCK-----"/>
        <p style={{fontSize:13,color:"#756d5e"}}>公钥保存在 PLAN B 后台，供你加密开奖号码。公钥不能解密；对应私钥必须由你自己保管。</p>
        <button disabled={busy} onClick={saveSettings} style={{padding:"12px 22px",background:"#8a7040",color:"white",border:0,borderRadius:8}}>保存设置</button>
      </section>

      <section style={{background:"#fffaf0",padding:24,borderRadius:14,border:"1px solid #d7c9a8",marginTop:18}}>
        <h2>PGP 加密号码录入</h2>
        <p style={{fontSize:13,color:"#756d5e"}}>将加密后的开奖资料粘贴到下方，再在本机输入对应私钥解密。私钥与密码不会上传服务器，也不会写入开奖记录。</p>
        <label>PGP 加密密文</label><textarea style={{...inputStyle,minHeight:160,fontFamily:"monospace"}} value={ciphertext} onChange={e=>{setCiphertext(e.target.value);setDecrypted(false)}} placeholder="-----BEGIN PGP MESSAGE-----"/>
        <label style={{display:"block",marginTop:16}}>你的 PGP 私钥（仅在本机浏览器使用）</label><textarea style={{...inputStyle,minHeight:130,fontFamily:"monospace"}} value={privateKey} onChange={e=>setPrivateKey(e.target.value)} placeholder="-----BEGIN PGP PRIVATE KEY BLOCK-----"/>
        <label style={{display:"block",marginTop:16}}>私钥密码（如有）</label><input type="password" style={inputStyle} value={passphrase} onChange={e=>setPassphrase(e.target.value)} autoComplete="off"/>
        <button disabled={busy} onClick={decryptNumbers} style={{marginTop:18,padding:"13px 24px",background:"#292319",color:"#fff",border:0,borderRadius:8}}>{busy?"处理中…":"在本机解密并读取号码"}</button>
      </section>

      <section style={{background:"#fffaf0",padding:24,borderRadius:14,border:"1px solid #d7c9a8",marginTop:18}}>
        <h2>解密结果与定时开奖</h2>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:12}}>
          <div><label>开奖期数</label><input style={inputStyle} value={round} onChange={e=>{setRound(e.target.value);setDecrypted(false)}}/></div>
          <div><label>特码</label><input style={inputStyle} value={special} onChange={e=>{setSpecial(e.target.value);setDecrypted(false)}}/></div>
        </div>
        <label style={{display:"block",marginTop:16}}>六个平码</label><input style={inputStyle} value={main} onChange={e=>{setMain(e.target.value);setDecrypted(false)}}/>
        <label style={{display:"block",marginTop:16}}>前端自动开奖时间（按 GMT+8 选择）</label><input type="datetime-local" style={inputStyle} value={scheduledAt} onChange={e=>setScheduledAt(e.target.value)}/>
        <div style={{background:"#f1eadb",padding:16,borderRadius:8,marginTop:18,lineHeight:1.8}}>
          <b>开奖结果预览</b><div>{brand||"LUCKYCHAIN"}｜第 {round||"—"} 期</div><div>平码：{main||"—"}｜特码：{special||"—"}</div>
          <div style={{fontSize:12,color:decrypted?"#436b3d":"#8a7040"}}>{decrypted?"PGP 解密已通过 · 请核对号码":"尚未完成 PGP 解密验证"}</div>
        </div>
        <button disabled={busy||!decrypted} onClick={createSchedule} style={{marginTop:18,padding:"14px 24px",background:"#8a7040",color:"#fff",border:0,borderRadius:8}}>确认并建立定时开奖计划</button>
        {status&&<p role="status" style={{marginTop:14,padding:12,background:"#eee5d3",borderRadius:8,wordBreak:"break-word"}}>{status}</p>}
      </section>

      <section style={{background:"#fffaf0",padding:24,borderRadius:14,border:"1px solid #d7c9a8",marginTop:18}}>
        <h2>开奖计划记录</h2>
        {records.length===0?<p>暂无开奖计划</p>:records.map(d=><article key={d.round} style={{borderTop:"1px solid #ddd2bd",padding:"12px 0"}}><b>第 {d.round} 期 · {d.brandName}</b><div>{d.description}</div><small>开奖时间：{new Date(d.scheduledAt).toLocaleString("zh-CN",{timeZone:"Asia/Shanghai"})} · {d.status==="completed"?"已完成":"等待开奖"}</small></article>)}
      </section>
      <p style={{fontSize:12,color:"#837b6b",marginTop:24}}>提示：免费测试版采用轻量文件存储；PGP 解密在浏览器本机完成。请不要在公共电脑使用私钥。公开部署前必须增加 OWNER 登录保护及 HTTPS。</p>
    </section>
  </main>;
}
