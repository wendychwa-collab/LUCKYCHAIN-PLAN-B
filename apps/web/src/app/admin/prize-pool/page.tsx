"use client";
import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import AdminLogoutButton from "../admin-logout-button";

type Snapshot = { id: string; pool_date: string; amount: string; currency_code: string; source_type: string; source_note: string; created_at: string };
export default function PrizePoolAdminPage() {
  const [date,setDate]=useState(()=>new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Taipei"}));
  const [amount,setAmount]=useState("");
  const [currency,setCurrency]=useState("USDT");
  const [note,setNote]=useState("");
  const [history,setHistory]=useState<Snapshot[]>([]);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [error,setError]=useState("");
  async function load() {
    const response=await fetch("/api/v1/admin/prize-pool",{credentials:"same-origin",cache:"no-store"});
    if(!response.ok) throw new Error(response.status===401?"管理員 Session 無效":"讀取獎池歷史失敗");
    const data=await response.json(); setHistory((data.snapshots??[]) as Snapshot[]);
  }
  useEffect(()=>{load().catch(e=>setError(e instanceof Error?e.message:"讀取失敗"));},[]);
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true);setError("");setMessage("");
    try {
      const response=await fetch("/api/v1/admin/prize-pool",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({poolDate:date,amount,currencyCode:currency,sourceNote:note})});
      const data=await response.json().catch(()=>({}));
      if(!response.ok) throw new Error(data.message||"公布獎池失敗");
      setMessage("已新增獎池公布快照。前端將顯示最新版本，舊紀錄仍保留。");
      setAmount("");setNote("");await load();
    } catch(e){setError(e instanceof Error?e.message:"公布失敗");}
    finally{setBusy(false);}
  }
  return <main className="admin-shell"><div className="admin-backdrop"/>
    <header className="admin-topbar"><Link href="/" className="admin-brand"><span className="admin-brand-mark">台</span><span>台灣六合彩<small>OPERATIONS CONSOLE</small></span></Link><div className="admin-top-meta">PRIZE POOL DISCLOSURE <span className="admin-preview-tag">MANUAL SNAPSHOT</span></div><AdminLogoutButton/></header>
    <section className="admin-intro"><div className="admin-eyebrow">CONTROL ROOM / TRANSPARENCY</div><h1>獎池資訊管理</h1><p>輸入指定日期的獎池公布金額及來源說明。每次提交都會建立不可覆寫的新紀錄，公開端顯示當日最新一筆。</p></section>
    <section className="admin-dashboard-panel"><div className="admin-dashboard-head"><div><span className="admin-card-kicker">PUBLISH POOL SNAPSHOT</span><h2>新增獎池公布</h2></div><Link className="admin-back-link" href="/admin/dashboard">返回營運總覽 ↗</Link></div>
      <form className="admin-inline-form" onSubmit={submit}>
        <div className="admin-form-grid">
          <label>公布日期（台北時間）<input type="date" required value={date} onChange={e=>setDate(e.target.value)}/></label>
          <label>獎池金額<input required inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)} placeholder="例如 25000.00"/></label>
          <label>計價幣別<select value={currency} onChange={e=>setCurrency(e.target.value)}><option>USDT</option><option>USDC</option><option>BNB</option></select></label>
          <label className="wide">來源及備註<input required maxLength={500} value={note} onChange={e=>setNote(e.target.value)} placeholder="例如：營運方公布的本期獎池估算，資料截至…"/></label>
        </div>
        <p className="admin-dashboard-note">注意：目前此功能記錄的是管理員公布資料，不代表鏈上合約餘額或已託管資產。若未來要顯示鏈上實際獎池，需另接合約地址及鏈上讀取驗證。</p>
        <button className="admin-action-button" type="submit" disabled={busy||!amount.trim()||!note.trim()}>{busy?"提交中…":"新增並公布獎池快照"}</button>
      </form>
      {error&&<div className="admin-dashboard-message admin-form-error" role="alert">{error}</div>}
      {message&&<div className="admin-dashboard-message admin-form-message" role="status">{message}</div>}
    </section>
    <section className="admin-dashboard-panel"><div className="admin-dashboard-head"><div><span className="admin-card-kicker">APPEND-ONLY HISTORY</span><h2>歷次公布紀錄</h2></div></div>
      {history.length===0?<p className="admin-dashboard-note">目前尚無獎池公布紀錄。</p>:<div className="admin-round-list">{history.map(item=><article className="admin-round-item" key={item.id}><div className="admin-round-copy"><b>{item.pool_date} · {Number(item.amount).toLocaleString("en-US",{maximumFractionDigits:8})} {item.currency_code}</b><small>{item.source_note}</small><small>{new Date(item.created_at).toLocaleString("zh-TW",{timeZone:"Asia/Taipei",hour12:false})} · 管理員人工公布</small></div></article>)}</div>}
    </section><footer className="admin-footer"><span>TAIWAN LOTTO · ADMIN CONSOLE</span><Link href="/admin/dashboard">營運總覽</Link><span>獎池公布採追加紀錄，不覆寫歷史</span></footer>
  </main>;
}
