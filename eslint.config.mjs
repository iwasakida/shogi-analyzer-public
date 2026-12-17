// ESLint の設定（2026-11-28。Next.js 16 で `next lint` がなくなったため、.eslintrc.json から移した）
// 対象は `npm run lint` の app・components・lib・src（`next lint` の既定と同じ）
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

const config = [
  ...nextVitals,
  ...nextTypescript,
  {
    rules: {
      "react-hooks/exhaustive-deps": "warn",
      "@typescript-eslint/no-unused-vars": ["error", { ignoreRestSiblings: true }],
      // eslint-plugin-react-hooks 7 で入った React Compiler 向けの規則。このアプリは React Compiler を使っておらず、
      // 指摘（約80か所）は今の動作では問題にならない。更新前（.eslintrc.json）と同じ規則のままにするため切る。
      // React Compiler を入れるときに、1つずつ有効にして直す。
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/refs": "off",
      "react-hooks/purity": "off",
      "react-hooks/preserve-manual-memoization": "off",
      "react-hooks/immutability": "off",
      // ガイドからホーム（/）へは、今までどおりページを読み込み直して戻す。<a> のままにする
      "@next/next/no-html-link-for-pages": "off",
    },
  },
  { ignores: [".next*/**", "node_modules/**", "next-env.d.ts"] },
];

export default config;
