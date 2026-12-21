import type { Metadata } from "next";
import "./globals.css";
import LocaleControl from "./locale-control";
import PageNavigation from "./page-navigation";
import { AppKitProvider } from "./providers";

export const metadata: Metadata = {
  title: "LUCKYCHAIN | PLAN B Test",
  description: "LUCKYCHAIN PLAN B manual draw test version with Chinese on-chain records.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-TW">
      <body>
        <AppKitProvider>
          <LocaleControl />
          <PageNavigation />
          {children}
        </AppKitProvider>
      </body>
    </html>
  );
}
