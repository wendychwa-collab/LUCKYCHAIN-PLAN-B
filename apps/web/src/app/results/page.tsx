"use client";
import { useEffect, useState } from "react";
import "../records.css";
import BrandLabel from "../brand-label";

type Draw = { round:string; brandName:string; mainNumbers:number[]; specialNumber:number; description:string; status:string; txHash?:string|null; publishedAt?:string };
const API=process.env.NEXT_PUBLIC_PLAN_B_API_URL||"http://localhost:4000";

export default function ResultsPage(){
  const [records,setRecords]=useState<Draw[]>([]);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  useEffect(()=>{let active=true;fetch(API+"/api/draws",{cache:"no-store"}).then(r=>r.ok?r.json():Promise.reject(new Error("开奖记录暂时无法读取"))).then(data=>{if(active)setRecords(data)}).catch(e=>{if(active)setError(e.message)}).finally(()=>{if(active)setLoading(false)});return()=>{active=false}},[]);
  return <main className="records-page"><header className="records-header"><a className="portal-brand" href="/"><span className="portal-logo">台</span><span><BrandLabel/><small>每日开奖 · 公开记录</small></span></a><nav><a href="/">首页</a><a href="/play">参与中心</a><a href="/draw">开奖现场</a><a className="on" href="/results">历史开奖</a><a href="/account">我的账户</a></nav></header><section className="records-wrap"><span className="portal-overline">TRANSPARENT DRAW ARCHIVE</span><h1>历史开奖</h1><p>每一期开奖结果及链上交易资料将在这里留档。只有完成链上确认的期数才会标记为已上链。</p>
  {loading?<p>正在读取开奖记录…</p>:error?<p>{error}。请确认 PLAN B 后台服务已启动。</p>:records.length===0?<p>暂无已录入的开奖期数。</p>:<div className="records-table"><div className="records-th"><span>奖期</span><span>品牌</span><span>状态</span><span>开奖结果</span><span>链上核验</span></div>{records.map(r=><article className="records-row" key={r.round}><b>第 {r.round} 期</b><span>{r.brandName}</span><i>{r.status==="published"?"已上链":"待发布"}</i><span>{r.mainNumbers.map(n=>String(n).padStart(2,"0")).join(" · ")}　特码 {String(r.specialNumber).padStart(2,"0")}</span><span className="record-empty">{r.txHash?<a href={`https://testnet.bscscan.com/tx/${r.txHash}`} target="_blank" rel="noreferrer">查看 BNB 测试网交易 ↗</a>:"尚无交易记录"}</span></article>)}</div>}
  <div className="records-info"><b>链上核验资料</b><p>测试阶段采用 BNB 测试网。发布交易确认后，页面展示交易哈希及区块浏览器入口；品牌名称、期数、平码、特码、中文描述和发布时间戳由合约保存。</p></div></section></main>
}
