"use client";
import { useEffect, useState } from "react";
import "../records.css";
import BrandLabel from "../brand-label";

type Draw = { round:string; brandName:string; mainNumbers:number[]; specialNumber:number; description:string; status:string; scheduledAt:string; completedAt?:string; releaseVersion?:number };
const API=process.env.NEXT_PUBLIC_PLAN_B_API_URL||"http://localhost:4000";

export default function ResultsPage(){
  const [records,setRecords]=useState<Draw[]>([]);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  useEffect(()=>{let active=true;fetch(API+"/api/draws",{cache:"no-store"}).then(r=>r.ok?r.json():Promise.reject(new Error("开奖记录暂时无法读取"))).then(data=>{if(active)setRecords(data)}).catch(e=>{if(active)setError(e.message)}).finally(()=>{if(active)setLoading(false)});return()=>{active=false}},[]);
  return <main className="records-page"><header className="records-header"><a className="portal-brand" href="/"><span className="portal-logo">链</span><span><BrandLabel/><small>每日开奖 · 公开记录</small></span></a><nav><a href="/">首页</a><a href="/play">参与中心</a><a href="/draw">开奖现场</a><a className="on" href="/results">历史开奖</a><a href="/account">我的账户</a></nav></header><section className="records-wrap"><span className="portal-overline">MANUAL SCHEDULED DRAW ARCHIVE</span><h1>历史开奖</h1><p>本测试版本由 OWNER 预先录入号码，开奖机在设定时间自动逐颗揭晓。当前不连接区块链。</p>
  {loading?<p>正在读取开奖记录…</p>:error?<p>{error}。请确认 PLAN B 后台服务已启动。</p>:records.length===0?<p>暂无已安排的开奖期数。</p>:<div className="records-table"><div className="records-th"><span>奖期</span><span>品牌</span><span>状态</span><span>开奖结果</span><span>开奖时间（GMT+8）</span></div>{records.map(r=><article className="records-row" key={r.round}><b>第 {r.round} 期</b><span>{r.brandName}</span><i>{r.status==="completed"?"已开奖":"等待开奖"}</i><span>{r.status==="completed"?<>{r.mainNumbers.map(n=>String(n).padStart(2,"0")).join(" · ")}　特码 {String(r.specialNumber).padStart(2,"0")} <small>正式版本 V{r.releaseVersion ?? 1}</small></>:"开奖前暂不显示"}</span><span>{new Date(r.scheduledAt).toLocaleString("zh-CN",{timeZone:"Asia/Shanghai"})}</span></article>)}</div>}
  <div className="records-info"><b>测试版说明</b><p>开奖资料由后台加密录入并在 OWNER 浏览器本机解密，前端开奖机按预定时间展示。此阶段没有链上公布、钱包签名或区块浏览器交易记录。</p></div></section></main>
}
