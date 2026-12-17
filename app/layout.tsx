import type { Metadata, Viewport } from "next";
import "./globals.css";
import "./night-theme.css";
import "./kifu-theme.css";
import { headers } from "next/headers";
import { MobilePageScrollLock } from "../components/MobilePageScrollLock";
import { AccountGate } from "../components/AccountGate";

export const metadata: Metadata = {
  title: "KIFU — 将棋解析",
  description: "棋譜を貼り付けて局面を解析する将棋解析アプリ",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Next.js 15 から headers() は非同期（2026-11-28 に Next.js 16 へ更新）
  const requestHeaders = await headers();
  const design = requestHeaders.get("x-shogi-home-design");
  const identity = requestHeaders.get("x-shogi-account");
  const initialAccount = identity ? JSON.parse(identity) : null;
  return (
    <html lang="ja" data-home-design={design ?? undefined} className={design === "jellyfish-ascii" ? "theme-night" : undefined} suppressHydrationWarning>
      <head>
        {/* the black theme of 夜の水槽と金魚 from the very first paint (remembered per user on this device) */}
        {!design && <script dangerouslySetInnerHTML={{__html: `try{if(localStorage.getItem(${JSON.stringify("shogi-theme:" + (initialAccount?.id ?? ""))})==="night")document.documentElement.classList.add("theme-night")}catch(e){}`}}/>}
      </head>
      <body><MobilePageScrollLock/><AccountGate initialAccount={initialAccount}>{children}</AccountGate></body>
    </html>
  );
}
