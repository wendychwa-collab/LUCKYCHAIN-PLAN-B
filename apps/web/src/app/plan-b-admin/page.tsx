"use client";

import { useEffect, useState } from "react";
import { createWalletClient, custom, parseAbi, waitForTransactionReceipt } from "viem";
import { bscTestnet } from "viem/chains";

declare global { interface Window { ethereum?: any } }
const API = process.env.NEXT_PUBLIC_PLAN_B_API_URL || "http://localhost:4000";
const CONTRACT = process.env.NEXT_PUBLIC_PLAN_B_CONTRACT_ADDRESS as `0x${string}` | undefined;
const abi = parseAbi(["function publishDraw(string brandName,uint256 round,uint8[6] mainNumbers,uint8 specialNumber,string chineseDescription)"]);
const inputStyle: React.CSSProperties = { padding: "12px 14px", border: "1px solid #bcae8b", borderRadius: 8, background: "#fffdf8", color: "#241f18", width: "100%" };

export default function PlanBAdminPage() {
  const [brand,setBrand]=useState("LUCKYCHAIN");
  const [round,setRound]=useState("");
  const [main,setMain]=useState("03, 08, 16, 22, 31, 45");
  const [special,setSpecial]=useState("19");
  const [status,setStatus]=useState("");
  const [busy,setBusy]=useState(false);
  const [records,setRecords]=useState<any[]>([]);
  const [wallet,setWallet]=useState("");
  async function refresh(){ try { const [s,d]=await Promise.all([fetch(API+"/api/settings",{cache:"no-store"}),fetch(API+"/api/draws",{cache:"no-store"})]); if(s.ok)setBrand((await s.json()).brandName||"LUCKYCHAIN"); if(d.ok)setRecords(await d.json()); } catch { setStatus("尚未连接 PLAN B API。请先启动独立后台服务。"); } }
  useEffect(()=>{ void refresh(); },[]);
  async function saveBrand(){ setBusy(true); try { const r=await fetch(API+"/api/settings",{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({brandName:brand})}); const data=await r.json(); if(!r.ok)throw new Error(data.error); setStatus("品牌名称已保存。新发布期数将使用此名称。"); } catch(e:any){setStatus(e.message||"保存失败");} finally{setBusy(false);} }
  async function publish(){
    setBusy(true); setStatus("");
    try {
      const nums=main.split(/[,，\s]+/).filter(Boolean).map(Number); const specialNo=Number(special);
      const draftRes=await fetch(API+"/api/draws",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({round,mainNumbers:nums,specialNumber:specialNo})});
      const draft=await draftRes.json(); if(!draftRes.ok)throw new Error(draft.error);
      if(!window.ethereum)throw new Error("请先安装并打开支持 BNB Chain 的钱包。");
      if(!CONTRACT)throw new Error("尚未配置测试网合约地址；开奖资料已保存为草稿。");
      const client=createWalletClient({chain:bscTestnet,transport:custom(window.ethereum)});
      const [account]=await client.requestAddresses(); setWallet(account);
      const hash=await client.writeContract({account, address:CONTRACT, abi, functionName:"publishDraw", args:[draft.brandName,BigInt(round),nums as [number,number,number,number,number,number],specialNo,draft.description]});
      setStatus("交易已提交，正在等待 BNB 测试网确认："+hash);
      const receipt=await waitForTransactionReceipt(client,{hash});
      if(receipt.status!=="success")throw new Error("链上交易执行失败，开奖记录仍保留为草稿。");
      const confirm=await fetch(API+`/api/draws/${encodeURIComponent(round)}/confirm`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({txHash:hash})});
      const result=await confirm.json(); if(!confirm.ok)throw new Error(result.error);
      setStatus("已提交并记录链上交易："+hash); setRound(""); await refresh();
    } catch(e:any){setStatus(e.shortMessage||e.message||"发布失败"); await refresh();} finally{setBusy(false);}
  }
  return <main style={{minHeight:"100vh",background:"#f2eee4",color:"#292319",padding:"40px 20px",fontFamily:"Arial,sans-serif"}}>
    <section style={{maxWidth:900,margin:"0 auto"}}>
      <a href="/" style={{color:"#806b42"}}>← 返回网站首页</a>
      <p style={{letterSpacing:4,color:"#987b45",marginTop:28}}>LUCKYCHAIN · PLAN B TEST CONSOLE</p>
      <h1 style={{fontSize:34,margin:"8px 0"}}>OWNER 手动开奖后台</h1>
      <p style={{color:"#70695d"}}>测试版本：录入开奖资料、预览中文描述，并由 OWNER 钱包签名发布到 BNB 测试网。</p>
      <section style={{background:"#fffaf0",padding:24,borderRadius:14,border:"1px solid #d7c9a8",marginTop:24}}>
        <h2>品牌名称设置</h2><p style={{fontSize:13,color:"#756d5e"}}>默认 LUCKYCHAIN，可随时修改；每期链上记录保留发布当时的品牌名称。</p>
        <div style={{display:"flex",gap:10,flexWrap:"wrap"}}><input style={{...inputStyle,flex:"1 1 260px"}} value={brand} maxLength={48} onChange={e=>setBrand(e.target.value)} /><button disabled={busy} onClick={saveBrand} style={{padding:"12px 22px",background:"#8a7040",color:"white",border:0,borderRadius:8}}>保存品牌名称</button></div>
      </section>
      <section style={{background:"#fffaf0",padding:24,borderRadius:14,border:"1px solid #d7c9a8",marginTop:18}}>
        <h2>手动开奖发布</h2>
        <label>开奖期数</label><input style={inputStyle} value={round} onChange={e=>setRound(e.target.value)} placeholder="例如：20261221" />
        <label style={{display:"block",marginTop:16}}>六个平码（逗号分隔）</label><input style={inputStyle} value={main} onChange={e=>setMain(e.target.value)} />
        <label style={{display:"block",marginTop:16}}>一个特码</label><input style={inputStyle} value={special} onChange={e=>setSpecial(e.target.value)} />
        <div style={{background:"#f1eadb",padding:16,borderRadius:8,marginTop:18,lineHeight:1.8}}><b>中文上链描述预览</b><div>{brand||"LUCKYCHAIN"}｜第 {round||"—"} 期</div><div>平码：{main.split(/[,，\s]+/).filter(Boolean).join("、")}｜特码：{special||"—"}</div></div>
        <button disabled={busy||!round.trim()} onClick={publish} style={{marginTop:18,padding:"14px 24px",background:"#292319",color:"#fff",border:0,borderRadius:8,cursor:"pointer"}}>{busy?"处理中…":"连接钱包并发布到 BNB 测试网"}</button>
        {wallet&&<p style={{fontSize:12,color:"#5d6c4d",wordBreak:"break-all"}}>当前钱包：{wallet}</p>}
        {status&&<p role="status" style={{marginTop:14,padding:12,background:"#eee5d3",borderRadius:8,wordBreak:"break-word"}}>{status}</p>}
      </section>
      <section style={{background:"#fffaf0",padding:24,borderRadius:14,border:"1px solid #d7c9a8",marginTop:18}}>
        <h2>已录入期数</h2>{records.length===0?<p>暂无记录</p>:records.map(d=><article key={d.round} style={{borderTop:"1px solid #ddd2bd",padding:"12px 0"}}><b>第 {d.round} 期 · {d.brandName}</b><div>{d.description}</div><small>{d.status==="published"?"已上链":"草稿"} {d.txHash||""}</small></article>)}
      </section>
      <p style={{fontSize:12,color:"#837b6b",marginTop:24}}>测试版本提示：目前为轻量后台。合约 OWNER 校验和钱包签名已保留；正式上线前仍需补齐身份验证、审计、备份及交易确认检查。</p>
    </section>
  </main>;
}
