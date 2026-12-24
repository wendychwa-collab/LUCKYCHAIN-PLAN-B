"use client";

import { useAppKit, useAppKitAccount } from "@reown/appkit/react";
import "./nft.css";

export default function NftExchangePage() {
  const { open } = useAppKit();
  const { address, isConnected } = useAppKitAccount();
  const walletEnabled = Boolean(process.env.NEXT_PUBLIC_PROJECT_ID);

  return (
    <main className="nft-page">
      <header className="nft-header">
        <a className="nft-brand" href="/"><span>L</span> Luckychain</a>
        <nav aria-label="主導航">
          <a href="/">首頁</a><a href="/play">參與中心</a><a href="/results">歷史開獎</a><a href="/account">用戶中心</a><a className="active" href="/nft">NFT 兌換專場</a>
        </nav>
        <button type="button" onClick={() => walletEnabled && open()} disabled={!walletEnabled}>{!walletEnabled ? "錢包連接未設定" : isConnected && address ? `${address.slice(0,6)}…${address.slice(-4)}` : "連接錢包 ↗"}</button>
      </header>

      <section className="nft-hero">
        <div className="nft-copy">
          <span className="nft-eyebrow">EXCLUSIVE DIGITAL COLLECTIBLE</span>
          <h1>專屬 NFT<br/><em>積分兌換專場</em></h1>
          <p>以平台積分兌換限量數位收藏品。每件藏品的兌換資格、所需積分及供應數量，將以正式公告為準。</p>
          <div className="nft-status"><i/> 首款藏品 · 神秘預告</div>
        </div>
        <div className="nft-art-card" aria-label="黑山羚羊造型的隱私黑影 NFT 預覽">
          <div className="nft-art-glow"/>
          <div className="nft-art-title">2027 紀念版 NFT</div>
          <svg className="nft-antelope" viewBox="0 0 520 420" role="img" aria-label="威武羊角的黑山羊黑色剪影">
            <defs>
              <linearGradient id="antelopeShade" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#252a24"/><stop offset=".48" stopColor="#0b0e0b"/><stop offset="1" stopColor="#020302"/></linearGradient>
              <filter id="antelopeBlur"><feGaussianBlur stdDeviation="2"/></filter>
            </defs>
            <ellipse cx="260" cy="365" rx="178" ry="15" fill="#000" opacity=".6" filter="url(#antelopeBlur)"/>
            {/* 身體、背線、胸口與腹部 */}
            <path d="M92 235 C111 196 161 177 223 181 C266 183 301 197 335 190 C354 186 370 171 384 154 C397 138 418 135 434 146 C447 156 444 174 431 186 C416 200 398 205 386 221 C378 234 374 253 369 273 L357 333 L340 333 L344 261 C327 279 306 288 282 289 L273 342 L255 342 L256 286 C231 288 207 281 187 268 L171 337 L153 337 L158 253 C142 265 126 268 111 260 C99 254 93 246 92 235Z" fill="url(#antelopeShade)" stroke="#343a32" strokeWidth="2"/>
            {/* 四肢及蹄部 */}
            <path d="M164 252 L158 337 L153 354 L171 354 L178 338 L190 270Z M254 282 L255 342 L249 359 L268 359 L275 342 L280 286Z M342 255 L340 333 L334 352 L353 352 L360 333 L365 269Z" fill="#050706" stroke="#262b25" strokeWidth="1.5"/>
            <path d="M151 352 L174 352 L172 361 L148 361Z M247 357 L270 357 L269 366 L244 366Z M332 350 L356 350 L354 359 L329 359Z" fill="#020302"/>
            {/* 頸部、頭部、口鼻與鬍鬚 */}
            <path d="M335 197 C352 171 370 148 394 145 C411 142 429 151 437 165 C445 180 432 195 414 204 C397 213 384 228 375 246 C362 238 348 220 335 197Z" fill="url(#antelopeShade)" stroke="#30372e" strokeWidth="2"/>
            <path d="M423 173 C445 166 465 170 477 181 C483 188 478 198 466 201 L436 205 C424 202 416 190 423 173Z" fill="#080b08"/>
            <path d="M435 197 C441 215 435 229 424 241 C421 224 418 211 423 201Z" fill="#050706"/>
            <path d="M377 215 Q389 232 397 242" stroke="#171c17" strokeWidth="7" strokeLinecap="round" fill="none"/>
            {/* 耳朵 */}
            <path d="M398 157 Q374 133 354 140 Q365 159 393 169Z" fill="#080b08" stroke="#343a32" strokeWidth="2"/>
            {/* 兩支雄健、向後彎曲的山羊角 */}
            <path d="M397 151 C383 119 365 91 365 58 C365 31 378 15 391 19 C406 24 399 43 390 57 C379 77 391 103 411 130" fill="none" stroke="#030504" strokeWidth="17" strokeLinecap="round"/>
            <path d="M397 151 C383 119 365 91 365 58 C365 31 378 15 391 19" fill="none" stroke="#41473d" strokeWidth="2.5" opacity=".6"/>
            <path d="M416 151 C427 117 443 91 467 75 C488 61 506 68 501 83 C496 98 477 102 464 118 C450 136 449 153 447 169" fill="none" stroke="#030504" strokeWidth="16" strokeLinecap="round"/>
            <path d="M416 151 C427 117 443 91 467 75" fill="none" stroke="#41473d" strokeWidth="2.5" opacity=".6"/>
            {/* 尾巴 */}
            <path d="M99 226 Q76 211 66 192 Q61 182 69 178 Q78 176 85 191 L111 211" fill="#080b08" stroke="#252b24" strokeWidth="2"/>
            {/* 背部微弱輪廓光 */}
            <path d="M112 231 C145 194 193 190 233 194 C277 197 311 211 342 197" fill="none" stroke="#697163" strokeWidth="2" opacity=".22"/>
          </svg>
          <div className="nft-art-caption">2027 COMMEMORATIVE EDITION</div>
          <div className="nft-art-caption">BLACK MOUNTAIN ANTELOPE · SHADOW FORM</div>
        </div>
      </section>

      <section className="nft-details">
        <div className="nft-section-title"><span>THE FIRST DROP</span><h2>黑影 · 黑山羚羊</h2><p>目前僅公開剪影輪廓，完整外觀及藏品設定將保留至正式揭曉。</p></div>
        <div className="nft-info-grid">
          <article><span>藏品狀態</span><strong>神秘黑影</strong><small>隱私不可見預覽</small></article>
          <article><span>兌換方式</span><strong>平台積分</strong><small>不需直接支付加密貨幣</small></article>
          <article><span>所需積分</span><strong>待正式公告</strong><small>尚未設定兌換門檻</small></article>
          <article><span>供應數量</span><strong>待正式公告</strong><small>以鏈上正式發行資料為準</small></article>
        </div>
        <div className="nft-redeem-panel">
          <div><span className="nft-eyebrow">REDEMPTION</span><h3>兌換即將開放</h3><p>積分餘額、兌換扣點及 NFT 發放流程尚待正式後端與智能合約接通。現階段不會收取積分，也不會要求錢包簽署交易。</p></div>
          <button type="button" disabled>尚未開放兌換</button>
        </div>
        <p className="nft-footnote">安全提醒：請勿向任何人提供錢包助記詞或私鑰。正式兌換只會透過本站公告的流程進行。</p>
      </section>
      <footer className="nft-footer"><span>© Luckychain</span><a href="/account">前往用戶中心 ↗</a></footer>
    </main>
  );
}
