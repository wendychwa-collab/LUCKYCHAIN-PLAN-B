"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { useSiteLocale, translateSiteText } from "./locale-control";

type ElementName = "木" | "火" | "土" | "金" | "水";
type StageBall = { number: number; element: ElementName; color: string; stemBranch: string; animal: string; animalGlyph: string };
const ELEMENT_TRACKS = [
  { element: "金", key: "metal", english: "METAL" },
  { element: "木", key: "wood", english: "WOOD" },
  { element: "水", key: "water", english: "WATER" },
  { element: "火", key: "fire", english: "FIRE" },
  { element: "土", key: "earth", english: "EARTH" },
] as const;

type BeamMotion = { duration: number; delay: number };
const DEFAULT_BEAM_MOTION: BeamMotion[] = [
  { duration: 0.46, delay: -0.17 },
  { duration: 0.61, delay: -0.42 },
  { duration: 0.39, delay: -0.08 },
  { duration: 0.72, delay: -0.55 },
];
function nextBeamMotion(): BeamMotion[] {
  // Visual-only randomness: it never changes a draw number or VRF result.
  return Array.from({ length: 4 }, () => ({ duration: 0.34 + Math.random() * 0.42, delay: -(Math.random() * 0.9) }));
}

const ANIMAL_NAME_EN: Record<string,string> = { 鼠:"Rat",牛:"Ox",虎:"Tiger",兔:"Rabbit",龙:"Dragon",蛇:"Snake",马:"Horse",羊:"Goat",猴:"Monkey",鸡:"Rooster",狗:"Dog",猪:"Pig" };
const ANIMAL_NAME_TW: Record<string,string> = { 鼠:"鼠",牛:"牛",虎:"虎",兔:"兔",龙:"龍",蛇:"蛇",马:"馬",羊:"羊",猴:"猴",鸡:"雞",狗:"狗",猪:"豬" };
function animalLabel(animal:string, locale:"zh-TW"|"zh-CN"|"en") {
  return locale === "en" ? (ANIMAL_NAME_EN[animal] ?? animal) : locale === "zh-TW" ? (ANIMAL_NAME_TW[animal] ?? animal) : animal;
}

type Props = {
  balls: StageBall[];
  onStart?: () => void;
  onStop?: () => void;
  onReveal?: (number:number,slot:number) => void;
  drawNumbers?: number[];
  autoStartAt?: string | null;
};

export default function LotteryDrawStage({ balls,onStart,onStop,onReveal,drawNumbers,autoStartAt }: Props) {
  const locale = useSiteLocale();
  const t = (value: string) => translateSiteText(value, locale);
  const [active,setActive] = useState(false);
  const [revealed,setRevealed] = useState<number[]>([]);
  const [current,setCurrent] = useState<number|null>(null);
  const [step,setStep] = useState(-1);
  const [round,setRound] = useState(0);
  const [specialDelayMs,setSpecialDelayMs] = useState(20000);
  const [specialRemaining,setSpecialRemaining] = useState(0);
  const [focusSearching,setFocusSearching] = useState(false);
  const [beamMotion,setBeamMotion] = useState<BeamMotion[]>(DEFAULT_BEAM_MOTION);
  const callbacks = useRef({ onReveal, onStop });
  const activeDrawNumbers = drawNumbers?.length === 7 ? drawNumbers : [];
  const startedSchedule = useRef<string | null>(null);
  const startRef = useRef<() => void>(() => {});
  callbacks.current = { onReveal, onStop };

  const ballsByElement = useMemo(() => {
    return ELEMENT_TRACKS.map((track) => ({
      ...track,
      balls: balls.filter((ball) => ball.element === track.element),
    }));
  },[balls]);

  const special = revealed.length===7;
  const waitingForSpecial = active && step===6;
  const heroValue = waitingForSpecial ? null : current;
  const heroBall = heroValue === null ? null : balls.find((ball) => ball.number === heroValue);
  const heroColor = heroBall?.color ?? "#e5bd72";

  useEffect(()=>{
    if(!active){setFocusSearching(false);return;}
    if(step>=7){setActive(false);setFocusSearching(false);return;}
    setFocusSearching(true);
    const delay = step===6 ? specialDelayMs : (step===0 ? 3800 : 4200);
    let advanceTimer: number | undefined;
    const timer=window.setTimeout(()=>{
      const number=activeDrawNumbers[step];
      setCurrent(number);
      setRevealed(prev=>[...prev,number]);
      setFocusSearching(false);
      callbacks.current.onReveal?.(number,step);
      // Hold the revealed number and its zodiac animal on stage before the next light sweep.
      advanceTimer=window.setTimeout(()=>setStep(value=>value+1),1000);
    },delay);
    return ()=>{
      window.clearTimeout(timer);
      if(advanceTimer!==undefined) window.clearTimeout(advanceTimer);
    };
  },[active,step,specialDelayMs,activeDrawNumbers]);

  useEffect(()=>{
    if(!waitingForSpecial){setSpecialRemaining(0);return;}
    const due=Date.now()+specialDelayMs;
    const tick=()=>setSpecialRemaining(Math.max(0,Math.ceil((due-Date.now())/1000)));
    tick();
    const timer=window.setInterval(tick,250);
    return ()=>window.clearInterval(timer);
  },[waitingForSpecial,specialDelayMs]);

  const start=()=>{
    if(active || activeDrawNumbers.length !== 7) return;
    const suspenseDelay=15000+Math.floor(Math.random()*15001);
    setRevealed([]);
    setCurrent(null);
    setStep(0);
    setSpecialRemaining(0);
    setSpecialDelayMs(suspenseDelay);
    setRound(value=>value+1);
    setActive(true);
    onStart?.();
  };
  startRef.current = start;
  useEffect(()=>{
    if(!autoStartAt) return;
    const check=()=>{
      if(Date.now() >= Date.parse(autoStartAt) && activeDrawNumbers.length === 7 && startedSchedule.current !== autoStartAt){
        startedSchedule.current = autoStartAt;
        startRef.current();
      }
    };
    check();
    const timer=window.setInterval(check,1000);
    return ()=>window.clearInterval(timer);
  },[autoStartAt,activeDrawNumbers]);

  const stop=()=>{
    setActive(false);
    setStep(-1);
    setSpecialRemaining(0);
    setFocusSearching(false);
    onStop?.();
  };

  const label = activeDrawNumbers.length !== 7 ? "等待後台建立開獎計劃" : waitingForSpecial
    ? "六個平碼已全部揭曉 · 特碼壓軸倒數中"
    : active
      ? "五行星軌運行 · 平碼逐顆揭曉 " + Math.min(step+1,6) + "/6"
      : special
        ? "本輪開獎完成 · 七個號碼已全部展示"
        : "五行星軌待命 · 等待開啟舞台";
  const countdown = String(Math.floor(specialRemaining/60)).padStart(2,"0") + ":" + String(specialRemaining%60).padStart(2,"0");
  const specialElapsed = Math.max(0, specialDelayMs - specialRemaining * 1000);
  const beamCycleSeconds = waitingForSpecial ? Math.max(0.11, 0.24 - (specialElapsed / specialDelayMs) * 0.13) : 0.38;
  const spotlightClass = "lc-plan-spotlight" + (focusSearching ? " is-searching" : heroBall ? " is-locked" : " is-idle") + (waitingForSpecial ? " is-special-countdown" : "");

  return <div className="lc-draw-stage lc-celestial-stage lc-five-element-stage">
    <div className="lc-draw-stage-head">
      <div className="lc-stage-brand"><span className="lc-stage-emblem">✦</span><div><b>{locale === "en" ? "THE CELESTIAL DRAW" : locale === "zh-CN" ? "星辰开奖" : "星辰開獎"}</b><small>{t("五行星軌 · 奢華揭曉儀式")}</small></div></div>
      <span className="lc-stage-edition">{locale === "en" ? "49 PLANETS" : locale === "zh-CN" ? "49颗星球" : "49顆星球"} <i /> {locale === "en" ? "FIVE ELEMENT ORBITS" : locale === "zh-CN" ? "五行星轨" : "五行星軌"}</span>
    </div>

    <div className="lc-plan-stage">
      <section className="lc-matrix-shell lc-celestial-vault lc-orbital-vault" aria-label={t("四十九顆星球 · 五行追逐星軌")}>
        <div className="lc-celestial-sky-wash" />
        <div className="lc-celestial-caption">
          <span>{locale === "en" ? "01 / THE FIVE ELEMENT ORBITS" : locale === "zh-CN" ? "01 / 五行星轨" : "01 / 五行星軌"}</span>
          <b>{t("四十九顆星球 · 五行追逐星軌")}</b>
          {locale === "en" && <small>METAL · WOOD · WATER · FIRE · EARTH</small>}
        </div>
        <div className="lc-orbiting-system">
          {ballsByElement.map((track) => (
            <div key={track.element} className={"lc-element-lane lane-" + track.key} aria-label={locale === "en" ? track.english + " orbit" : track.element + "行星軌道"}>
              <span className="lc-orbit-lane-label">{locale === "en" ? track.english : track.element}{locale === "en" && <small>{track.english}</small>}</span>
              {track.balls.map((ball,index) => {
                const speed = 8.5 + ((ball.number + index * 3) % 6) * 1.15;
                const phase = index / Math.max(track.balls.length,1);
                const size = 29 + ((ball.number * 7) % 4) * 3;
                const isCurrent = current === ball.number && !focusSearching && !waitingForSpecial;
                const isDrawn = revealed.includes(ball.number);
                return (
                  <div
                    key={ball.number}
                    className={
                      "lc-orbit-planet" +
                      (isDrawn ? " is-drawn" : "") +
                      (isCurrent ? " is-current" : "") +
                      (special && isCurrent ? " is-special-star" : "")
                    }
                    style={{
                      width: size + "px",
                      height: size + "px",
                      zIndex: isCurrent ? 40 : 5 + ((ball.number * 13) % 10),
                      animationDuration: speed + "s",
                      animationDelay: -(phase * speed) + "s",
                      ["--element-color" as string]: ball.color,
                    } as CSSProperties}
                    aria-label={locale === "en" ? "Number " + String(ball.number).padStart(2,"0") + " · " + track.english : (locale === "zh-CN" ? "号码 " : "號碼 ") + String(ball.number).padStart(2,"0") + " · " + (locale === "zh-CN" ? "五行" : "五行") + ball.element}
                    title={locale === "en" ? String(ball.number).padStart(2,"0") + " · " + track.english : (locale === "zh-CN" ? "五行" : "五行") + ball.element + " · " + String(ball.number).padStart(2,"0")}
                  >
                    <span>{String(ball.number).padStart(2,"0")}</span>
                    <i />
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <div className="lc-element-legend">
          {ELEMENT_TRACKS.map((track) => {
            const color = balls.find((ball) => ball.element === track.element)?.color ?? "#d9c18c";
            return <span key={track.element} style={{ ["--legend-color" as string]: color } as CSSProperties}><i />{locale === "en" ? track.english : track.element}</span>;
          })}
        </div>
        <div className="lc-celestial-footer">
          <span><i /> {t("五行行星沿各自軌道高速追逐運行")}</span>
          <b>{revealed.length} / 7 {t("已點亮")}</b>
        </div>
      </section>

      <section
        className={spotlightClass}
        aria-live="polite"
        style={{ ["--hero-element-color" as string]: heroColor, ["--beam-cycle-duration" as string]: beamCycleSeconds + "s" } as CSSProperties}
      >
        <div className="lc-spotlight-topline"><span>{locale === "en" ? "02 / GRAND SPOTLIGHT" : "02 / 聚光主舞台"}</span><b>{locale === "en" ? "THE REVEAL STAGE" : locale === "zh-CN" ? "揭晓舞台" : "揭曉舞台"}</b></div>
        <div className="lc-spotlight-lightbeam" />
        <div className="lc-spotlight-beams" aria-hidden="true" style={{ ["--beam-cycle-duration" as string]: beamCycleSeconds + "s" } as CSSProperties}>
          {beamMotion.map((motion,index) => {
            const duration = waitingForSpecial ? Math.max(0.1, Math.min(beamCycleSeconds, motion.duration)) : motion.duration;
            return <i key={index} className={"beam beam-" + ["one","two","three","four"][index]}
              style={{ ["--beam-duration" as string]: duration + "s", ["--beam-delay" as string]: motion.delay + "s" } as CSSProperties} />;
          })}
        </div>
        <div className="lc-hero-orbit lc-hero-orbit-a" />
        <div className="lc-hero-orbit lc-hero-orbit-b" />
        <div className="lc-hero-medallion">
          <div className="lc-hero-medallion-inner">
            <span className="lc-hero-star">✦</span>
            <strong key={round+"-"+step+"-"+current} className={"lc-plan-hero-number "+(special?"is-special":"")}>{heroValue===null?"?":String(heroValue).padStart(2,"0")}</strong>
            {heroBall && <span className="lc-hero-animal-glyph">{heroBall.animalGlyph}</span>}
            {heroBall && <small className="lc-hero-animal-label">{animalLabel(heroBall.animal,locale)} · {heroBall.stemBranch}</small>}
          </div>
        </div>
        <span className="lc-plan-kicker">{t(waitingForSpecial?"特碼壓軸倒數":special?"特碼已揭曉":"聚光揭曉 · 星光鎖定")}</span>
        <strong className="lc-spotlight-caption">{t(waitingForSpecial?"平碼已齊 · 特碼即將登場":heroValue===null?"等待第一顆星點亮":special?"壓軸特碼 · 正式揭曉":"第 "+revealed.length+" 個平碼 · 星光聚焦")}</strong>
        <small className="lc-spotlight-subcaption">{locale === "en" ? `${revealed.length}/7 NUMBERS REVEALED` : locale === "zh-CN" ? `已揭晓 ${revealed.length}/7 个号码` : `已揭曉 ${revealed.length}/7 個號碼`}</small>
        {waitingForSpecial && <div className="lc-special-countdown"><span>{locale === "en" ? "SPECIAL REVEAL IN" : locale === "zh-CN" ? "特别号码揭晓倒数" : "特別號碼揭曉倒數"}</span><strong>{countdown}</strong><small>{t("特碼將於平碼全部揭曉後 15–30 秒登場")}</small></div>}
        {heroBall && <span className="lc-hero-element-tag">{locale === "en" ? (({木:"WOOD",火:"FIRE",土:"EARTH",金:"METAL",水:"WATER"} as Record<string,string>)[heroBall.element] + " · ELEMENTAL STAR") : locale === "zh-CN" ? heroBall.element + "行星球" : heroBall.element + "行星球"}</span>}
      </section>
    </div>

    <div className="lc-stage-controls">
      <button type="button" onClick={start} disabled={active || activeDrawNumbers.length !== 7}>{t(activeDrawNumbers.length===7?(revealed.length===7?"再次播放本期開獎":"等待預定時間自動開獎"):"等待後台建立開獎計劃")}</button>
      <button type="button" className="secondary" onClick={stop} disabled={!active}>{t("停止開獎動畫")}</button>
      <span className="lc-stage-controls-hint">{t(label)}</span>
    </div>
    <p className="lc-draw-note">{t(waitingForSpecial ? "平碼已全部公布，正在進行 15–30 秒壓軸倒數。" : "本測試版的七個號碼由 OWNER 預先錄入；前端在設定時間按六個平码與一個特码的顺序逐颗揭晓，不连接区块链。")}</p>
  </div>;
}
