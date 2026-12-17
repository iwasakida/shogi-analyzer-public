import type { Metadata } from "next";
import { GuideView } from "../GuideView";

export const metadata: Metadata = {
  title: "使い方ガイド（PC版） — KIFU",
  description: "将棋解析アプリをPCで使うときの画面の見方と、設定できる項目の一覧",
};

export default function GuidePcPage() {
  return <GuideView device="pc" />;
}
