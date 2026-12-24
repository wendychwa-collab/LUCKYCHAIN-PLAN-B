"use client";

import "./draw.css";

import { useEffect, useMemo, useState } from "react";

type ElementName = "木" | "火" | "土" | "金" | "水";
type Animal = "马" | "羊" | "猴" | "鸡" | "狗" | "猪" | "鼠" | "牛" | "虎" | "兔" | "龙" | "蛇";
type NumberInfo = { number: number; stemBranch: string; animal: Animal; element: ElementName; color: string };

const stems = ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸"];
const branches = ["子", "丑", "寅", "卯", "辰", "巳", "午", "未", "申", "酉", "戌", "亥"];
const animals: Animal[] = ["鼠", "牛", "虎", "兔", "龙", "蛇", "马", "羊", "猴", "鸡", "狗", "猪"];
const elementByStem: ElementName[] = ["木", "木", "火", "火", "土", "土", "金", "金", "水", "水"];
const colors: Record<ElementName, string> = { 木: "#4e9b69", 火: "#d45b45", 土: "#bd9146", 金: "#c5a85c", 水: "#5785b7" };
const animalGlyph: Record<Animal, string> = { 马: "🐎", 羊: "🐑", 猴: "🐒", 鸡: "🐓", 狗: "🐕", 猪: "🐖", 鼠: "🐀", 牛: "🐂", 虎: "🐅", 兔: "🐇", 龙: "🐉", 蛇: "🐍" };

// 2026 丙午年作为当前展示映射基准；正式映射须按立春时刻锁定 Mapping Version。
function getNumberInfo(number: number): NumberInfo {
  const cycleIndex = (42 + number - 1) % 60; // 0-based cycle index 42 is 丙午; number 01 starts at 丙午
  const stemIndex = cycleIndex % 10;
  const branchIndex = cycleIndex % 12;
  const element = elementByStem[stemIndex];
  return {
    number,
    stemBranch: stems[stemIndex] + branches[branchIndex],
    animal: animals[branchIndex],
    element,
    color: colors[element],
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export default function DrawPreviewPage() {
  const [revealed, setRevealed] = useState<number[]>([]);
  const [rolling, setRolling] = useState(false);
  const [specialShown, setSpecialShown] = useState(false);
  const [activeSlot, setActiveSlot] = useState(0);
  const [displayNumber, setDisplayNumber] = useState(1);
  const [runId, setRunId] = useState(0);
  const [replayKey, setReplayKey] = useState(0);

  const specialDemoNumber = 28;
  const revealedInfo = useMemo(() => revealed.map(getNumberInfo), [revealed]);
  const specialInfo = getNumberInfo(specialDemoNumber);

  useEffect(() => {
    if (!rolling) return;
    let cancelled = false;
    const animate = async () => {
      for (let slot = revealed.length; slot < 6; slot += 1) {
        if (cancelled) return;
        setActiveSlot(slot);
        for (let tick = 0; tick < 18; tick += 1) {
          if (cancelled) return;
          setDisplayNumber(1 + Math.floor(Math.random() * 49));
          await sleep(55 + tick * 5);
        }
        let candidate = 1 + Math.floor(Math.random() * 49);
        while (revealed.includes(candidate) || revealed.slice(0, slot).includes(candidate) || candidate === specialDemoNumber) {
          candidate = (candidate % 49) + 1;
        }
        setDisplayNumber(candidate);
        setRevealed((previous) => [...previous, candidate]);
        await sleep(650);
      }
      if (!cancelled) {
        setActiveSlot(6);
        await sleep(900);
        setSpecialShown(true);
        setRolling(false);
      }
    };
    void animate();
    return () => { cancelled = true; };
  }, [rolling, runId]);

  function startDemo() {
    if (rolling) return;
    setRevealed([]);
    setSpecialShown(false);
    setActiveSlot(0);
    setDisplayNumber(1);
    setRunId((value) => value + 1);
    setRolling(true);
    setReplayKey((value) => value + 1);
  }

  return (
    <main className="draw-page">
      <div className="draw-topbar">
        <a className="brand" href="/"><span className="brand-mark">L</span><span>Luckychain</span></a>
        <a className="draw-back" href="/">返回首页 ↗</a>
      </div>
      <section className="draw-hero">
        <p className="eyebrow">THE REVEAL EXPERIENCE · PREVIEW</p>
        <h1>揭晓时刻</h1>
        <p>六个平码依序揭晓，最后公开特码。每个号码同时呈现生肖动物、干支与五行色彩。</p>
        <span className="demo-warning">动态演示 · 非真实开奖 · 未连接 Chainlink VRF</span>
      </section>

      <section className="draw-machine" aria-label="动态摇奖演示">
        <div className="machine-header"><span>Luckychain · DRAW MACHINE</span><span>ROUND 001 / DEMO</span></div>
        <div className="machine-window">
          <div className="machine-orbit orbit-a" /><div className="machine-orbit orbit-b" />
          <div className="machine-core"><span>天机</span><small>随机揭晓体验</small></div>
          <div className="machine-sparks">✦　✧　✦</div>
        </div>
        <div className="rolling-display">
          <span className="rolling-label">{rolling ? `正在揭晓第 ${activeSlot + 1} 个平码` : specialShown ? "本轮演示完成" : "等待开始"}</span>
          <div className={rolling ? "rolling-number is-rolling" : "rolling-number"} key={replayKey}>{String(displayNumber).padStart(2, "0")}</div>
          <span className="rolling-caption">{rolling ? "号码滚动中…" : "依序揭晓 · 过程演示"}</span>
        </div>
        <div className="machine-controls">
          <button type="button" className="button button-primary draw-start" onClick={startDemo} disabled={rolling}>
            {rolling ? "摇奖进行中…" : revealed.length || specialShown ? "重新播放演示" : "开始动态摇奖"}
          </button>
          <p>演示号码由浏览器临时生成，仅用于展示动画与版式，不代表公平随机数或链上结果。</p>
        </div>
      </section>

      <section className="result-section">
        <div className="result-heading"><div><p className="eyebrow">SIX SEQUENTIAL REVEALS</p><h2>平码</h2></div><span>依次揭晓 · 01 — 06</span></div>
        <div className="number-grid">
          {Array.from({ length: 6 }, (_, index) => {
            const info = revealedInfo[index];
            return <article className={info ? "number-card number-visible" : "number-card"} key={index}>
              <span className="slot-label">平码 {String(index + 1).padStart(2, "0")}</span>
              <div className="number-orb" style={info ? { borderColor: info.color, boxShadow: `0 0 24px ${info.color}33` } : undefined}>
                {info ? String(info.number).padStart(2, "0") : "—"}
              </div>
              {info ? <><span className="animal-glyph">{animalGlyph[info.animal]}</span><strong>{info.animal} · {info.stemBranch}</strong><span className="element-label" style={{ color: info.color }}><i style={{ background: info.color }} />天干五行 · {info.element}</span></> : <span className="waiting-label">{rolling && activeSlot === index ? "正在揭晓" : "等待揭晓"}</span>}
            </article>;
          })}
        </div>
      </section>

      <section className="special-section">
        <div className="result-heading"><div><p className="eyebrow">FINAL REVEAL</p><h2>特码</h2></div><span>平码全部揭晓后公开</span></div>
        <article className={specialShown ? "special-card special-visible" : "special-card"}>
          <div className="special-seal">特</div>
          <div className="special-result">
            <span className="slot-label">特码 · 最后揭晓</span>
            {specialShown ? <><strong className="special-number">{String(specialDemoNumber).padStart(2, "0")}</strong><span className="animal-glyph">{animalGlyph[specialInfo.animal]}</span><b>{specialInfo.animal} · {specialInfo.stemBranch}</b><span className="element-label" style={{ color: specialInfo.color }}><i style={{ background: specialInfo.color }} />天干五行 · {specialInfo.element}</span></> : <><strong className="special-number">?</strong><span className="waiting-label">平码揭晓完成后，最后公开</span></>}
          </div>
        </article>
      </section>

      <section className="draw-note">
        <h3>生肖与天干五行说明</h3>
        <p>本界面以2026丙午年映射作为视觉演示基准：号码01从丙午开始顺排六十甲子；生肖按地支对应，五行颜色按天干五行显示。正式每期必须锁定立春交节时刻、时区及 Mapping Version，并在开奖页面公开映射版本与校验资料。</p>
        <p>正式开奖会显示真实链上记录：VRF 请求与回调、六个平码的逐个揭晓证明，以及最后特码开封后的复算结果。当前均未接入。</p>
      </section>
      <footer><a className="brand" href="/"><span className="brand-mark">L</span><span>Luckychain</span></a><p>仅为动态交互预览，不构成真实开奖、中奖或奖金承诺。</p></footer>
    </main>
  );
}
