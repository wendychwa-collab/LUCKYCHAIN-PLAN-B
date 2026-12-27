"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createAppKit } from "@reown/appkit/react";
import { WagmiAdapter } from "@reown/appkit-adapter-wagmi";
import { bscTestnet, type AppKitNetwork } from "@reown/appkit/networks";
import { cookieStorage, createStorage, WagmiProvider } from "wagmi";

// AppKit hooks must be initialized during static rendering even when CI has no Reown secret/config.
// This placeholder is never used for a real connection; wallet actions are disabled unless the
// operator configures NEXT_PUBLIC_PROJECT_ID in the deployment environment.
const projectId = process.env.NEXT_PUBLIC_PROJECT_ID || "00000000000000000000000000000000";
const networks: [AppKitNetwork, ...AppKitNetwork[]] = [bscTestnet];
const queryClient = new QueryClient();

const wagmiAdapter = projectId
  ? new WagmiAdapter({
      projectId,
      networks,
      ssr: true,
      storage: createStorage({ storage: cookieStorage }),
    })
  : null;

if (projectId && wagmiAdapter) {
  createAppKit({
    adapters: [wagmiAdapter],
    projectId,
    networks,
    defaultNetwork: bscTestnet,
    // Explicitly enable browser-injected wallets such as the Chrome MetaMask extension.
    enableInjected: true,
    enableEIP6963: true,
    metadata: {
      name: "LUCKYCHAIN",
      description: "LUCKYCHAIN PLAN B Web3 test interface",
      url: typeof window === "undefined" ? "https://example.com" : window.location.origin,
      icons: [],
    },
    featuredWalletIds: [
      "20459438007b75f4f4acb98bf29aa3b800550309646d375da5fd4aac6c2a2c66", // TokenPocket
      "971e689d0a5be527bac79629b4ee9b925e82208e5168b733496a09c0faed0709", // OKX Wallet
      "4622a2b2d6af1c9844944291e5e7351a6aa24cd7b23099efac1b2fd875da31a0", // Trust Wallet
      "8a0ee50d1f22f6651afcae7eb4253e52a3310b90af5daef78a8c4929a9bb99d4", // Binance Web3 Wallet
      "38f5d18bd8522c244bdd70cb4a68e0e718865155811c043f052fb9f1c51de662", // Bitget Wallet
      "0b415a746fb9ee99cce155c2ceca0c6f6061b1dbca2d722b3ba16381d0562150", // SafePal
      "c57ca95b47569778a828d19178114f4db188b89b763c899ba0be274e97267d96", // MetaMask
      "18388be9ac2d02726dbac9777c96efaac06d744b2f6d580fccdd4127a6d01fd1", // Rabby
      "a797aa35c0fadbfc1a53e7f675162ed5226968b44a19ee3d24385c64d1d3c393", // Phantom
    ],
    excludeWalletIds: [
      "fd20dc426fb37566d803205b19bbc1d4096b248ac04548e3cfb6b3a38bd033aa", // Coinbase Wallet
    ],
    allWallets: "SHOW",
    features: {
      connectorTypeOrder: ["injected", "walletConnect", "recent"],
      analytics: false,
      email: false,
      socials: [],
      onramp: false,
      swaps: false,
    },
    themeMode: "dark",
    themeVariables: {
      "--w3m-accent": "#d0ad68",
      "--w3m-color-mix": "#111a14",
      "--w3m-border-radius-master": "2px",
    },
  });
}

export function AppKitProvider({ children }: { children: React.ReactNode }) {
  if (!wagmiAdapter) return <>{children}</>;
  return (
    <WagmiProvider config={wagmiAdapter.wagmiConfig}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </WagmiProvider>
  );
}
