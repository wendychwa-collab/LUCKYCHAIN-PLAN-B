"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useAppKit, useAppKitAccount } from "@reown/appkit/react";
import { useSiteLocale, translateSiteText } from "./locale-control";

type Profile = { username: string | null; avatar: string; wallet: string };

export default function WalletIdentity({ compact = false }: { compact?: boolean }) {
  const locale = useSiteLocale();
  const t = (value: string) => translateSiteText(value, locale);
  const { address, isConnected } = useAppKitAccount();
  const { open } = useAppKit();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      if (!address || !isConnected) { setProfile(null); setChecking(false); return; }
      setChecking(true);
      fetch("/api/v1/wallet-auth/me", { credentials: "same-origin", cache: "no-store" })
        .then(async response => response.ok ? response.json() : null)
        .then(data => {
          if (!active) return;
          const wallet = typeof data?.wallet === "string" ? data.wallet : "";
          setProfile(wallet.toLowerCase() === address.toLowerCase() ? {
            wallet,
            username: typeof data.username === "string" ? data.username : null,
            avatar: typeof data.avatar === "string" ? data.avatar : "🌱",
          } : null);
        })
        .catch(() => { if (active) setProfile(null); })
        .finally(() => { if (active) setChecking(false); });
    };
    refresh();
    window.addEventListener("luckychain:wallet-session", refresh);
    return () => {
      active = false;
      window.removeEventListener("luckychain:wallet-session", refresh);
    };
  }, [address, isConnected]);

  const short = useMemo(() => address ? `${address.slice(0,6)}…${address.slice(-4)}` : "", [address]);

  if (!isConnected || !address) {
    return <button type="button" className="lc-wallet-identity lc-wallet-connect" data-locale-managed="true"
      onClick={() => void open({ view: "Connect", namespace: "eip155" })}>
      {t(compact ? "連接錢包 ↗" : "連接錢包")}
    </button>;
  }
  if (checking) return <Link href="/account" className="lc-wallet-identity lc-wallet-signed-in" data-locale-managed="true">
    <span className="lc-wallet-avatar">🌱</span><span className="lc-wallet-user-copy"><strong>{t("確認登入狀態…")}</strong><small>{short}</small></span>
  </Link>;
  if (!profile) return <Link href="/account" className="lc-wallet-identity lc-wallet-connect" data-locale-managed="true">
    <span>{t(compact ? "完成簽名登入 ↗" : "完成簽名登入")}</span><small>{short}</small>
  </Link>;
  return <Link href="/account" className="lc-wallet-identity lc-wallet-signed-in" data-locale-managed="true" title={`${t("已驗證錢包")} ${short} · ${t("管理個人資料")}`}>
    <span className="lc-wallet-avatar" aria-hidden="true">{profile.avatar}</span>
    <span className="lc-wallet-user-copy"><strong>{profile.username || t("LuckyChain 用戶")}</strong><small>{t("已驗證")} · {short}</small></span>
    <span className="lc-wallet-check" aria-label={t("已驗證登入")}>✓</span>
  </Link>;
}
