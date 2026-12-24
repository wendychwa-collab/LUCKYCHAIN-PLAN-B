"use client";

import "./homepage.css";
import LotteryDrawStage from "./lottery-draw-stage";
import { useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import WalletIdentity from "./wallet-identity";
import BrandLabel from "./brand-label";
import { useSiteLocale, translateSiteText } from "./locale-control";
import { animalGlyph, animals, branches, getGanzhiYearIndex, getNextLiChunUtc, getNumberInfo, getNumberInfoForYear, stems } from "./number-calendar";
import type { Animal, ElementName, NumberInfo } from "./number-calendar";

const PLAN_B_API = process.env.NEXT_PUBLIC_PLAN_B_API_URL || "http://localhost:4000";

type ScheduledDraw = { round:string; mainNumbers:number[]; specialNumber:number; scheduledAt:string; status:string };

function beijingParts(now: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  return Object.fromEntries(parts.map((part) => [part.type, part.value])) as Record<string, string>;
}

function nextDrawAt(now: Date) {
  const p = beijingParts(now);
  let target = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), 13, 0, 0);
  if (now.getTime() >= target) target += 24 * 60 * 60 * 1000;
  return target;
}

function ganzhiDate(date: Date) {
  const p = beijingParts(date);
  const year = Number(p.year), month = Number(p.month), day = Number(p.day);
  const stemsList = ["甲","乙","丙","丁","戊","己","庚","辛","壬","癸"];
  const branchesList = ["子","丑","寅","卯","辰","巳","午","未","申","酉","戌","亥"];
  const animalsList = ["鼠","牛","虎","兔","龙","蛇","马","羊","猴","鸡","狗","猪"];
  const yearIndex = getGanzhiYearIndex(date);
  const yearText = stemsList[yearIndex % 10] + branchesList[yearIndex % 12];
  const boundaries = [[2,4],[3,6],[4,5],[5,6],[6,6],[7,7],[8,8],[9,8],[10,8],[11,7],[12,7],[1,6]];
  let monthIndex = -1;
  for (let i = 0; i < boundaries.length; i++) {
    const [m, d] = boundaries[i];
    if ((month > m || (month === m && day >= d)) || (m === 1 && (month === 1 && day >= d))) monthIndex = i;
  }
  if (monthIndex < 0) monthIndex = 10;
  const tigerStemStart = [2,4,6,8,0][yearIndex % 5];
  const monthStem = stemsList[(tigerStemStart + monthIndex) % 10];
  const monthBranch = branchesList[(2 + monthIndex) % 12];
  const monthText = monthStem + monthBranch;
  const currentUtc = Date.UTC(year, month - 1, day);
  const anchorUtc = Date.UTC(2000, 0, 7); // 2000-01-07 为甲子日
  const dayIndex = ((Math.floor((currentUtc - anchorUtc) / 86400000) % 60) + 60) % 60;
  const dayText = stemsList[dayIndex % 10] + branchesList[dayIndex % 12];
  const yearAnimal = animalsList[yearIndex % 12];
  return { ganzhi: `${yearText}年 · ${monthText}月 · ${dayText}日`, gregorian: `${year}年 ${String(month).padStart(2,"0")}月 ${String(day).padStart(2,"0")}日`, yearAnimal };
}

function formatCountdown(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return { days, hours: String(hours).padStart(2, "0"), minutes: String(minutes).padStart(2, "0"), seconds: String(seconds).padStart(2, "0") };
}

const animalNamesEnglish: Record<string,string> = { 鼠:"Rat",牛:"Ox",虎:"Tiger",兔:"Rabbit",龙:"Dragon",蛇:"Snake",马:"Horse",羊:"Goat",猴:"Monkey",鸡:"Rooster",狗:"Dog",猪:"Pig" };
const animalNamesTraditional: Record<string,string> = { 鼠:"鼠",牛:"牛",虎:"虎",兔:"兔",龙:"龍",蛇:"蛇",马:"馬",羊:"羊",猴:"猴",鸡:"雞",狗:"狗",猪:"豬" };
const elementNamesEnglish: Record<ElementName,string> = { 木:"Wood",火:"Fire",土:"Earth",金:"Metal",水:"Water" };
function localizedAnimal(animal: string, locale: "zh-TW" | "zh-CN" | "en") { return locale === "en" ? (animalNamesEnglish[animal] ?? animal) : locale === "zh-TW" ? (animalNamesTraditional[animal] ?? animal) : animal; }
function localizedElement(element: ElementName, locale: "zh-TW" | "zh-CN" | "en") { return locale === "en" ? elementNamesEnglish[element] : element; }
function formatGregorianDate(date: Date, locale: "zh-TW" | "zh-CN" | "en") {
  const localeTag = locale === "en" ? "en-SG" : locale === "zh-CN" ? "zh-CN" : "zh-TW";
  return new Intl.DateTimeFormat(localeTag,{timeZone:"Asia/Taipei",year:"numeric",month:"2-digit",day:"2-digit"}).format(date);
}

function formatLiChunTime(timestamp: number, locale: "zh-TW" | "zh-CN" | "en") {
  const localeTag = locale === "en" ? "en-SG" : locale === "zh-CN" ? "zh-CN" : "zh-TW";
  return new Intl.DateTimeFormat(localeTag, {
    timeZone: "Asia/Taipei",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(new Date(timestamp));
}

const historyItems = [
  { round: "手动定时开奖", date: "OWNER 预先录入六个平码与一个特码", result: "等待计划", status: "测试版" },
  { round: "前端开奖机", date: "到达设定时间后自动逐颗揭晓", result: "七个号码", status: "自动执行" },
  { round: "链上公布", date: "本测试阶段暂不启用", result: "后续阶段", status: "暂缓" },
];

export default function HomePage() {
  const locale = useSiteLocale();
  const t = (value: string) => translateSiteText(value, locale);
  const [now, setNow] = useState(() => new Date(0));
  const [countdown, setCountdown] = useState(0);
  const [prizePool, setPrizePool] = useState<{poolDate:string;mode?:"manual"|"wallet";walletAddress?:string;snapshot:null|{amount:string;currency_code:string;created_at:string;source_note:string};verifiedOnChain:boolean;message?:string}|null>(null);
  const [rolling, setRolling] = useState(false);
  const [scheduledDraw, setScheduledDraw] = useState<ScheduledDraw | null>(null);
  const scheduledNumbers = useMemo(() => scheduledDraw ? [...scheduledDraw.mainNumbers, scheduledDraw.specialNumber] : undefined, [scheduledDraw]);
  const [specialShown, setSpecialShown] = useState(false);
  const [phase, setPhase] = useState("等待正式开奖服务触发");
  const [specialNumber, setSpecialNumber] = useState<number | null>(null);
  const [nextSix, setNextSix] = useState<NumberInfo[]>([]);
  const specialInfo = useMemo(
    () => specialNumber === null ? null : getNumberInfo(specialNumber, now),
    [specialNumber, now],
  );

  const ganzhiYearIndex = getGanzhiYearIndex(now);
  const nextLiChunAt = getNextLiChunUtc(now);
  const numberYearStemBranch = stems[ganzhiYearIndex % 10] + branches[ganzhiYearIndex % 12];
  const numberYearAnimal = animals[ganzhiYearIndex % 12];
  const nextLiChunLabel = formatLiChunTime(nextLiChunAt, locale);
  const stageBalls = useMemo(
    () => Array.from({ length: 49 }, (_, index) => {
      const info = getNumberInfoForYear(index + 1, ganzhiYearIndex);
      return {
        number: info.number,
        element: info.element,
        color: info.color,
        stemBranch: info.stemBranch,
        animal: info.animal,
        animalGlyph: animalGlyph[info.animal],
      };
    }),
    [ganzhiYearIndex],
  );

  function startPreview() {
    setNextSix([]);
    setSpecialNumber(null);
    setSpecialShown(false);
    setRolling(true);
    setPhase("49 個號碼已就位，準備逐顆揭曉");
  }

  function stopPreview() {
    setRolling(false);
    setPhase("開獎預覽已停止");
  }

  function handleBallReveal(number: number, slot: number) {
    const info = getNumberInfo(number, now);
    if (slot < 6) {
      setNextSix((previous) => {
        const updated = [...previous];
        updated[slot] = info;
        return updated;
      });
      setPhase(slot === 5 ? "六個平碼已全部揭曉 · 特碼將於 15–30 秒後揭曉" : `已揭曉平碼 ${slot + 1}/6 · ${String(number).padStart(2, "0")}`);
    } else {
      setSpecialNumber(number);
      setSpecialShown(true);
      setRolling(false);
      setPhase(`本輪開獎完成 · 特碼 ${String(number).padStart(2, "0")}`);
      if (scheduledDraw) fetch(PLAN_B_API + "/api/draws/next", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(setScheduledDraw).catch(() => {});
    }
  }
  const countdownParts = formatCountdown(countdown);

  useEffect(() => {
    const update = () => {
      const current = new Date();
      setNow(current);
      const target = scheduledDraw?.status === "scheduled" ? Date.parse(scheduledDraw.scheduledAt) : nextDrawAt(current);
      setCountdown(Math.max(0, target - current.getTime()));
    };
    update();
    const timer = window.setInterval(update, 500);
    return () => window.clearInterval(timer);
  }, [scheduledDraw]);

  const dateInfo = ganzhiDate(now);

  useEffect(() => { let active = true; const loadNext = () => fetch(PLAN_B_API + "/api/draws/next", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(data => { if (active) setScheduledDraw(data); }).catch(() => {}); void loadNext(); const timer = window.setInterval(loadNext, 15000); return () => { active = false; window.clearInterval(timer); }; }, []);

  useEffect(() => {
    let active = true;
    const loadPrizePool = () => fetch("/api/v1/prize-pool/current", { cache: "no-store" })
      .then(r => r.ok ? r.json() : null)
      .then(data => { if (active && data) setPrizePool(data); })
      .catch(() => { if (active) setPrizePool(null); });
    void loadPrizePool();
    const timer = window.setInterval(loadPrizePool, 15000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  return (
    <main className="lc-home" data-locale-managed="true">
      <header className="lc-header">
        <a className="lc-brand" href="/"><span className="lc-brand-mark">L</span><span><BrandLabel /><small>{t("每日開獎 · 公開紀錄")}</small></span></a>
        <nav aria-label={t("主導航")}><a className="selected" href="/">{t("首頁")}</a><a href="/play">{t("參與中心")}</a><a href="/results">{t("歷史開獎")}</a><a href="/nft">{t("NFT 兌換專場")}</a><a href="/account">{t("我的帳戶")}</a></nav>
        <WalletIdentity compact />
      </header>

      <div className="lc-home-title">
        <div><span className="lc-eyebrow">{locale === "en" ? "DAILY DRAW · GMT+8" : locale === "zh-CN" ? "每日开奖 · GMT+8" : "每日開獎 · GMT+8"}</span><h1>{t("每日開獎現場")}</h1><p className="lc-calendar-date"><b>{locale === "en" ? "Stem–branch date · " : ""}{dateInfo.ganzhi}</b><span>{formatGregorianDate(now,locale)} · {localizedAnimal(dateInfo.yearAnimal,locale)}{locale === "en" ? " year" : "年"}</span></p><p>{t("依后台设定时间 · GMT+8 自动开奖")}</p></div>
        <div className="lc-live-status"><i />{t(rolling ? "開獎動畫進行中" : specialShown ? "本輪演示已完成" : "等待自動開獎")}</div>
      </div>

      <div className="lc-main-layout">
        <aside className="lc-side lc-history">
          <section className="lc-prize-pool lc-prize-pool-compact" aria-label={t("今日獎池公開資訊")}>
            <div><span className="lc-prize-kicker">{locale === "en" ? "TODAY'S PRIZE POOL" : locale === "zh-CN" ? "今日奖池" : "今日獎池"}</span><h2>{t("今日獎池")}</h2><p>{prizePool?.snapshot ? t(prizePool.snapshot.source_note) : t("今日獎池資料尚未公布，請留意官方更新。")}</p></div>
            <div className="lc-prize-amount"><strong>{prizePool?.snapshot ? Number(prizePool.snapshot.amount).toLocaleString("en-US",{maximumFractionDigits:8}) : "—"}</strong><b>{prizePool?.snapshot?.currency_code ?? t("待公布")}</b><small>{prizePool?.snapshot ? t("最後更新 ") + new Date(prizePool.snapshot.created_at).toLocaleString(locale === "en" ? "en-SG" : locale === "zh-CN" ? "zh-CN" : "zh-TW",{timeZone:"Asia/Taipei",hour12:false}) : t("尚無今日資料")}</small></div>
            <div className="lc-prize-proof">{prizePool?.verifiedOnChain ? t("BNB 測試網鏈上即時餘額 · 每 15 秒更新") : t("管理員公布快照 · 非鏈上餘額證明")}</div>
          </section>
          <div className="lc-side-heading"><span>{locale === "en" ? "PREVIOUS DRAWS" : locale === "zh-CN" ? "往期开奖" : "往期開獎"}</span><h2>{t("往期開獎紀錄")}</h2></div>
          {historyItems.map((item) => <article className="lc-history-item" key={item.round}><div><b>{t(item.round)}</b><small>{t(item.date)}</small></div><strong>{item.result}</strong><span>{t(item.status)}</span></article>)}
          <a className="lc-side-link" href="/results">{t("查看全部開獎紀錄")} <b>↗</b></a>

        </aside>

        <section className="lc-stage" aria-label={t("首頁逐顆開獎展示")}>
          <div className="lc-stage-top"><span>{t("手動定時開獎 · 逐顆揭曉")}</span><span>{locale === "en" ? "SCHEDULED / GMT+8" : locale === "zh-CN" ? "依后台设定时间 · GMT+8" : "每日 · 21:00 GMT+8"}</span></div>
          <div className="lc-year-cycle-banner" aria-label={t("年度號碼干支換碼規則")}>
            <div className="lc-year-cycle-primary">
              <span>{locale === "en" ? "ANNUAL GANZHI ANCHOR · LI CHUN RESET" : locale === "zh-CN" ? "年度干支基准 · 立春换码" : "年度干支基準 · 立春換碼"}</span>
              <strong>{t("本年度 01 號基準：")}{numberYearStemBranch} · {localizedAnimal(numberYearAnimal,locale)}{locale === "en" ? " year" : "年"}</strong>
            </div>
            <div className="lc-year-cycle-next">
              <span>{t("下次年度換碼 · GMT+8")}</span>
              <b>{nextLiChunLabel}</b>
            </div>
            <p>{t("02 號起依六十甲子順序遞增；49 個號碼的天干、生肖與五行均於每年立春交節時同步更新。")}</p>
          </div>
          <div className="lc-machine"><LotteryDrawStage balls={stageBalls} onStart={startPreview} onStop={stopPreview} onReveal={handleBallReveal} drawNumbers={scheduledNumbers} autoStartAt={scheduledDraw?.scheduledAt ?? null} /></div>
        {(() => {
          const drawInProgress = rolling;
          return drawInProgress ? (
            <div className="lc-countdown lc-countdown-paused" role="status" aria-live="polite">
              <div className="lc-countdown-copy"><span>{t("今日開獎進行中")}</span><b>GMT+8 · {scheduledDraw ? new Intl.DateTimeFormat("zh-CN",{timeZone:"Asia/Shanghai",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(scheduledDraw.scheduledAt)) : "21:00"}</b></div>
              <div className="lc-countdown-copy"><span>{t("開獎完成後恢復下期倒數")}</span></div>
            </div>
          ) : (
            <div className="lc-countdown">
              <div className="lc-countdown-copy"><span>{t("下期開獎倒數")}</span><b>GMT+8 · 21:00</b></div>
              <div className="lc-time-units">
                {countdownParts.days > 0 && <div><strong>{countdownParts.days}</strong><small>{t("天")}</small></div>}
                <div><strong>{countdownParts.hours}</strong><small>{t("時")}</small></div><i>:</i>
                <div><strong>{countdownParts.minutes}</strong><small>{t("分")}</small></div><i>:</i>
                <div><strong>{countdownParts.seconds}</strong><small>{t("秒")}</small></div>
              </div>
            </div>
          );
        })()}
          <div className="lc-phase">{t(phase)}</div>
          <section className="lc-results-block lc-star-board" aria-label={t("眾星捧月開獎號碼展示台")}>
            <div className="lc-star-board-heading">
              <div><span>{locale === "en" ? "THE SIX NUMBERS · THE SPECIAL STAR" : locale === "zh-CN" ? "六个正码 · 特别号码" : "六個正碼 · 特別號碼"}</span><h2>{t("眾星捧月 · 開獎展示台")}</h2></div>
              <small>{t("六顆平碼環繞中央特碼 · 逐步點亮 · 完整呈現")}</small>
            </div>
            <div className="lc-orbit-display">
              <div className="lc-results-satellite-side is-left">
                {Array.from({ length: 3 }, (_, index) => {
                  const info = nextSix[index];
                  return <article className={"lc-satellite-node " + (info ? "shown" : "pending")} key={index}>
                    <span className="lc-satellite-orb" style={info ? ({ ["--element-color" as string]: info.color } as CSSProperties) : undefined}><strong>{info ? String(info.number).padStart(2, "0") : "✦"}</strong></span>
                    <span className="lc-satellite-copy"><small>{t("平码")} {String(index + 1).padStart(2, "0")}</small><b>{info ? info.stemBranch + " · " + localizedAnimal(info.animal,locale) : t("等待星點亮起")}</b>{info && <em className="lc-result-animal-meta" style={{ color: info.color }}><span className="lc-result-animal-glyph">{animalGlyph[info.animal]}</span><span><b>{localizedAnimal(info.animal,locale)}</b> · {t("五行")}{localizedElement(info.element,locale)}</span></em>}</span>
                  </article>;
                })}
              </div>
              <article className={"lc-special-moon " + (specialShown ? "shown" : "pending")}>
                <div className="lc-moon-orbit lc-moon-orbit-one" />
                <div className="lc-moon-orbit lc-moon-orbit-two" />
                <div className="lc-moon-core" style={specialShown && specialInfo ? ({ ["--element-color" as string]: specialInfo.color } as CSSProperties) : undefined}>
                  <span>{locale === "en" ? "THE SPECIAL STAR" : locale === "zh-CN" ? "特别号码" : "特別號碼"}</span>
                  <strong>{specialShown ? String(specialNumber).padStart(2, "0") : "?"}</strong>
                  <b>{t("特別號碼")}</b>
                  <small>{specialShown && specialInfo ? specialInfo.stemBranch + " · " + localizedAnimal(specialInfo.animal,locale) : t("壓軸揭曉 · 尚未公開")}</small>
                  {specialShown && specialInfo && <em className="lc-special-animal-meta" style={{ color: specialInfo.color }}><span>{animalGlyph[specialInfo.animal]}</span><b>{localizedAnimal(specialInfo.animal,locale)} · {t("五行")}{localizedElement(specialInfo.element,locale)}</b></em>}
                </div>
              </article>
              <div className="lc-results-satellite-side is-right">
                {Array.from({ length: 3 }, (_, index) => {
                  const slot = index + 3;
                  const info = nextSix[slot];
                  return <article className={"lc-satellite-node " + (info ? "shown" : "pending")} key={slot}>
                    <span className="lc-satellite-orb" style={info ? ({ ["--element-color" as string]: info.color } as CSSProperties) : undefined}><strong>{info ? String(info.number).padStart(2, "0") : "✦"}</strong></span>
                    <span className="lc-satellite-copy"><small>{t("平码")} {String(slot + 1).padStart(2, "0")}</small><b>{info ? info.stemBranch + " · " + localizedAnimal(info.animal,locale) : t("等待星點亮起")}</b>{info && <em className="lc-result-animal-meta" style={{ color: info.color }}><span className="lc-result-animal-glyph">{animalGlyph[info.animal]}</span><span><b>{localizedAnimal(info.animal,locale)}</b> · {t("五行")}{localizedElement(info.element,locale)}</span></em>}</span>
                  </article>;
                })}
              </div>
            </div>
          </section>
          <div className="lc-demo-disclaimer">{t("目前為 PLAN B 手動定時測試版；開獎號碼由 OWNER 預先錄入，前端在設定時間逐顆揭曉。本階段不連接區塊鏈。")}</div>
        </section>

        <aside className="lc-side lc-zodiac-panel" aria-label={t("十二生肖動物展示")}>
          <div className="lc-side-heading">
            <span>{locale === "en" ? "THE CHINESE ZODIAC" : locale === "zh-CN" ? "十二生肖" : "十二生肖"}</span>
            <h2>{t("生肖圖鑑")}</h2>
            <p>{locale === "en" ? "Twelve traditional zodiac animals" : locale === "zh-CN" ? "十二種傳統生肖動物" : "十二種傳統生肖動物 · 雅致展示"}</p>
          </div>
          <div className="lc-zodiac-grid">
            {([
              ["鼠","🐀"],["牛","🐂"],["虎","🐅"],["兔","🐇"],
              ["龙","🐉"],["蛇","🐍"],["马","🐎"],["羊","🐐"],
              ["猴","🐒"],["鸡","🐓"],["狗","🐕"],["猪","🐖"],
            ] as const).map(([animal, emoji]) => (
              <div className="lc-zodiac-item" key={animal}>
                <span className="lc-zodiac-art" role="img" aria-label={localizedAnimal(animal,locale)}>{emoji}</span>
                <b>{localizedAnimal(animal,locale)}</b>
              </div>
            ))}
          </div>
          <p className="lc-zodiac-note">{locale === "en" ? "A cultural display · not a draw prediction" : locale === "zh-CN" ? "文化展示 · 不代表开奖结果或预测" : "文化裝飾展示 · 不代表開獎結果或預測"}</p>
        </aside>

      </div>

      <footer className="lc-footer"><span>© {t("每日开奖测试版")}</span><span>{t("開獎時間以 GMT+8（UTC+8）為準 · 開發預覽")}</span><a href="/play">{t("參與中心")} ↗</a></footer>
    </main>
  );
}
