import type { Metadata } from "next";
import "./globals.css";
import LocaleControl from "./locale-control";
import PageNavigation from "./page-navigation";
import { AppKitProvider } from "./providers";

export const metadata: Metadata = {
  title: "台湾六合彩",
  description: "台湾六合彩每日開獎資訊、號碼展示、歷史紀錄與公開驗證。開發預覽。",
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
