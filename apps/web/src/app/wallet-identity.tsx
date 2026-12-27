"use client";

import Link from "next/link";
import { useMemo } from "react";
import { useAppKit, useAppKitAccount } from "@reown/appkit/react";
import { useSiteLocale, translateSiteText } from "./locale-control";

export default function WalletIdentity({ compact = false }: { compact?: boolean }) {
  const locale = useSiteLocale();
  const t = (value: string) => translateSiteText(value, locale);
  const { address, isConnected } = useAppKitAccount();
  const { open } = useAppKit();
  const short = useMemo(() => address ? `${address.slice(0,6)}…${address.slice(-4)}` : "", [address]);

  if (!isConnected || !address) {
    return <button type="button" className="lc-wallet-identity lc-wallet-connect" data-locale-managed="true"
      onClick={() => void open({ view: "Connect", namespace: "eip155" })}>
      {t(compact ? "連接錢包 ↗" : "連接錢包")}
    </button>;
  }

  return <Link href="/account" className="lc-wallet-identity lc-wallet-signed-in" data-locale-managed="true"
    title={`${t("錢包已連接")} ${short} · ${t("查看錢包中心")}`}>
    <span className="lc-wallet-avatar" aria-hidden="true">🌱</span>
    <span className="lc-wallet-user-copy">
      <strong>{t("錢包已連接")}</strong>
      <small>{short}</small>
    </span>
    <span className="lc-wallet-check" aria-label={t("已連接")}>✓</span>
  </Link>;
}
