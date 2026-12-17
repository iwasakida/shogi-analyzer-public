import type { Metadata } from "next";
import { GuideView } from "../GuideView";

export const metadata: Metadata = {
  title: "使い方ガイド（スマホ版） — KIFU",
  description: "将棋解析アプリをスマホで使うときの画面の見方と、設定できる項目の一覧",
};

export default function GuideSpPage() {
  return <GuideView device="sp" />;
}
