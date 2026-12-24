"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import WalletIdentity from "./wallet-identity";

const pageNames: Record<string, string> = {
  "/account": "用戶中心",
  "/play": "參與中心",
  "/draw": "開獎體驗",
  "/results": "歷史開獎",
  "/nft": "NFT 兌換專場",
};

export default function PageNavigation() {
  const pathname = usePathname();
  const router = useRouter();
  if (!pathname || pathname === "/" || pathname === "/account" || pathname === "/play" || pathname === "/draw" || pathname === "/results" || pathname === "/nft" || pathname.startsWith("/admin")) return null;

  function goBack() {
    const state = window.history.state as { idx?: number } | null;
    if (typeof state?.idx === "number" && state.idx > 0) {
      router.back();
      return;
    }
    router.push("/");
  }

  return (
    <div className="lc-page-navigation" role="navigation" aria-label="頁面導覽">
      <button type="button" onClick={goBack} className="lc-page-back">
        <span aria-hidden="true">←</span><span>返回上一頁</span>
      </button>
      <span className="lc-page-current">{pageNames[pathname] ?? "Luckychain"}</span>
      <Link href="/" className="lc-page-home"><span aria-hidden="true">⌂</span><span>首頁</span></Link>
      <WalletIdentity compact />
    </div>
  );
}
