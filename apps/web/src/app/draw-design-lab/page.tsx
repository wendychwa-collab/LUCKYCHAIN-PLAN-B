"use client";

import { useEffect, useState, type CSSProperties } from "react";
import Link from "next/link";
import styles from "./draw-design-lab.module.css";

const DEMO_DRAW = [7, 14, 21, 28, 35, 42, 49];
const ELEMENT_COLORS = ["#75ad8b", "#d47e68", "#c5a66d", "#d4c184", "#79a9ca"];
const STAR_POINTS = Array.from({ length: 49 }, (_, index) => {
  const angle = index * 2.399963229728653;
  const radius = 18 + Math.sqrt(index + 1) * 16;
  return {
    number: index + 1,
    x: 210 + Math.cos(angle) * radius,
    y: 150 + Math.sin(angle) * radius * 0.7,
  };
});

function padded(value: number | null) {
  return value === null ? "—" : String(value).padStart(2, "0");
}

function RevealHero({
  current,
  isSpecial,
  variant,
}: {
  current: number | null;
  isSpecial: boolean;
  variant: "plan" | "star";
}) {
  return (
    <div className={styles.heroPanel} aria-live="polite">
      <span className={styles.heroEyebrow}>
        {isSpecial ? "FINAL REVEAL · 特別號" : "NUMBER REVEAL · 開獎揭曉"}
      </span>
      <div className={variant === "plan" ? styles.heroOrbPlan : styles.heroOrbStar}>
        <span className={isSpecial ? styles.heroNumberSpecial : styles.heroNumber}>
          {padded(current)}
        </span>
      </div>
      <p className={styles.heroCaption}>
        {current === null
          ? "等待第一個號碼揭曉"
          : isSpecial
            ? "最後揭曉 · 特別號"
            : "已揭曉號碼 · " + String(current).padStart(2, "0")}
      </p>
      <span className={styles.heroSubcaption}>
        {current === null ? "同一進度 · 同一組演示資料" : "依序呈現，不使用旋轉或彈跳"}
      </span>
    </div>
  );
}

function ResultStrip({ revealedCount }: { revealedCount: number }) {
  return (
    <div className={styles.resultStrip} aria-label="同步開獎結果">
      {DEMO_DRAW.map((number, index) => {
        const shown = index < revealedCount;
        const special = index === 6;
        return (
          <div
            className={[
              styles.resultCell,
              shown ? styles.resultShown : "",
              special ? styles.resultSpecial : "",
            ].filter(Boolean).join(" ")}
            key={number}
          >
            <span>{special ? "特別號" : "平碼 " + String(index + 1).padStart(2, "0")}</span>
            <strong>{shown ? padded(number) : "—"}</strong>
          </div>
        );
      })}
    </div>
  );
}

function PlanBPanel({
  current,
  drawnNumbers,
  revealedCount,
}: {
  current: number | null;
  drawnNumbers: number[];
  revealedCount: number;
}) {
  return (
    <section className={styles.designCard} aria-label="PLAN B 舞台聚光方案">
      <header className={styles.cardHeading}>
        <div>
          <span className={styles.cardKicker}>方案 A · PLAN B</span>
          <h2>舞台聚光揭曉</h2>
          <p>固定號碼矩陣 + 中央聚光主視覺</p>
        </div>
        <span className={styles.cardTag}>清晰 · 正式</span>
      </header>

      <div className={styles.planStage}>
        <div className={styles.numberMatrix} aria-label="49 個固定號碼">
          {Array.from({ length: 49 }, (_, index) => {
            const number = index + 1;
            const isCurrent = number === current;
            const isDrawn = drawnNumbers.includes(number);
            const isSpecial = isCurrent && revealedCount === 7;
            const className = [
              styles.matrixTile,
              isDrawn ? styles.matrixDrawn : "",
              isCurrent ? styles.matrixCurrent : "",
              isSpecial ? styles.matrixSpecial : "",
            ].filter(Boolean).join(" ");
            return (
              <span
                key={number}
                className={className}
                style={{ "--tile-color": ELEMENT_COLORS[index % ELEMENT_COLORS.length] } as CSSProperties}
              >
                {padded(number)}
              </span>
            );
          })}
        </div>
        <RevealHero current={current} isSpecial={revealedCount === 7} variant="plan" />
      </div>

      <ResultStrip revealedCount={revealedCount} />
      <p className={styles.cardFootnote}>49 格保持固定排列，只對當前號碼加光；不旋轉、不跳動。</p>
    </section>
  );
}

function StarMapPanel({
  current,
  drawnNumbers,
  revealedCount,
}: {
  current: number | null;
  drawnNumbers: number[];
  revealedCount: number;
}) {
  const constellation = drawnNumbers
    .map((number) => STAR_POINTS[number - 1])
    .map((point) => point.x + "," + point.y)
    .join(" ");

  return (
    <section className={styles.designCard} aria-label="星圖點亮方案">
      <header className={styles.cardHeading}>
        <div>
          <span className={styles.cardKicker}>方案 B · STAR MAP</span>
          <h2>星圖點亮揭曉</h2>
          <p>49 個固定星位 + 逐步連線成圖</p>
        </div>
        <span className={styles.cardTagStar}>沉浸 · 儀式感</span>
      </header>

      <div className={styles.starStage}>
        <div className={styles.starMapWrap}>
          <div className={styles.starMapLabel}>49 STARS · FIXED POSITIONS</div>
          <svg
            className={styles.starMap}
            viewBox="0 0 420 300"
            role="img"
            aria-label="49 個星位，已揭曉號碼逐步點亮並連線"
          >
            <defs>
              <radialGradient id="starGlow">
                <stop offset="0%" stopColor="#fff5cb" stopOpacity="0.9" />
                <stop offset="45%" stopColor="#d7bd83" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#d7bd83" stopOpacity="0" />
              </radialGradient>
            </defs>
            <ellipse cx="210" cy="150" rx="188" ry="132" className={styles.starOrbit} />
            <ellipse cx="210" cy="150" rx="132" ry="94" className={styles.starOrbitInner} />
            {drawnNumbers.length > 1 && (
              <polyline points={constellation} className={styles.constellationLine} />
            )}
            {STAR_POINTS.map((point) => {
              const isDrawn = drawnNumbers.includes(point.number);
              const isCurrent = current === point.number;
              return (
                <g key={point.number} className={isCurrent ? styles.starCurrent : isDrawn ? styles.starDrawn : styles.starIdle}>
                  {isCurrent && <circle cx={point.x} cy={point.y} r="17" fill="url(#starGlow)" />}
                  <circle
                    cx={point.x}
                    cy={point.y}
                    r={isCurrent ? 5.5 : isDrawn ? 4 : 2.8}
                    className={styles.starDot}
                  />
                  <text x={point.x + 7} y={point.y - 6} className={styles.starNumber}>
                    {String(point.number).padStart(2, "0")}
                  </text>
                </g>
              );
            })}
          </svg>
          <div className={styles.starMapLegend}>
            <span><i className={styles.legendDotIdle} />待揭曉</span>
            <span><i className={styles.legendDotOn} />已點亮</span>
            <span><i className={styles.legendDotCurrent} />當前號碼</span>
          </div>
        </div>
        <RevealHero current={current} isSpecial={revealedCount === 7} variant="star" />
      </div>

      <ResultStrip revealedCount={revealedCount} />
      <p className={styles.cardFootnote}>每個星位固定不移動，已揭曉號碼逐顆點亮並連成星圖。</p>
    </section>
  );
}

export default function DrawDesignLabPage() {
  const [revealedCount, setRevealedCount] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const drawnNumbers = DEMO_DRAW.slice(0, revealedCount);
  const current = revealedCount > 0 ? DEMO_DRAW[revealedCount - 1] : null;

  useEffect(() => {
    if (!isPlaying) return;
    if (revealedCount >= DEMO_DRAW.length) {
      setIsPlaying(false);
      return;
    }
    const delay = revealedCount === 6 ? 1900 : 1350;
    const timer = window.setTimeout(() => {
      setRevealedCount((count) => Math.min(DEMO_DRAW.length, count + 1));
    }, delay);
    return () => window.clearTimeout(timer);
  }, [isPlaying, revealedCount]);

  const start = () => {
    if (isPlaying) return;
    setRevealedCount(0);
    setIsPlaying(true);
  };
  const next = () => {
    if (isPlaying || revealedCount >= DEMO_DRAW.length) return;
    setRevealedCount((count) => Math.min(DEMO_DRAW.length, count + 1));
  };
  const reset = () => {
    setIsPlaying(false);
    setRevealedCount(0);
  };

  return (
    <main className={styles.labPage}>
      <header className={styles.labHeader}>
        <Link href="/" className={styles.labBrand}><span>L</span><b>Luckychain</b></Link>
        <span className={styles.labEyebrow}>LUCKYCHAIN · VISUAL DESIGN LAB</span>
        <h1>兩種揭曉方式，同步對照</h1>
        <p>同一組 49 個號碼、同一揭曉次序、同一尺寸規範，公平比較視覺效果。</p>
      </header>

      <section className={styles.controlPanel} aria-label="同步演示控制">
        <div className={styles.controlStatus}>
          <span className={isPlaying ? styles.statusLive : styles.statusIdle} />
          <div>
            <strong>{isPlaying ? "兩套方案正在同步揭曉" : revealedCount === 7 ? "本輪演示已完成" : "等待開始同步演示"}</strong>
            <small>進度 {revealedCount}/7 · 最後一顆為特別號</small>
          </div>
        </div>
        <div className={styles.progressTrack} aria-label={"已揭曉 " + revealedCount + " / 7"}>
          {DEMO_DRAW.map((number, index) => (
            <span
              key={number}
              className={[
                styles.progressSegment,
                index < revealedCount ? styles.progressDone : "",
                index === 6 ? styles.progressSpecial : "",
              ].filter(Boolean).join(" ")}
            />
          ))}
        </div>
        <div className={styles.controls}>
          <button type="button" onClick={start} disabled={isPlaying}>
            {revealedCount === 7 ? "重新同步播放" : "開始同步播放"}
          </button>
          <button type="button" className={styles.secondaryButton} onClick={next} disabled={isPlaying || revealedCount >= 7}>
            下一顆
          </button>
          <button type="button" className={styles.ghostButton} onClick={reset}>
            重置
          </button>
        </div>
      </section>

      <div className={styles.sizeGuide}>
        <span>統一尺寸基準</span>
        <b>49 格：36–40px</b>
        <b>主號碼：92px</b>
        <b>結果數字：22–24px</b>
        <b>桌面並排 · 手機上下</b>
      </div>

      <div className={styles.compareGrid}>
        <PlanBPanel current={current} drawnNumbers={drawnNumbers} revealedCount={revealedCount} />
        <StarMapPanel current={current} drawnNumbers={drawnNumbers} revealedCount={revealedCount} />
      </div>

      <footer className={styles.labFooter}>
        固定演示號碼：07 · 14 · 21 · 28 · 35 · 42 · 49。此頁只比較視覺表現，並非 VRF 隨機結果或正式開獎資料。
      </footer>
    </main>
  );
}
