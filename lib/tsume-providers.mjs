export const tsumeProviders = [
  {
    id: "yaneuraou-tsume-5m",
    name: "やねうら王 詰将棋500万問",
    sourceUrl: "https://yaneuraou.yaneu.com/2020/12/25/christmas-present/",
    rights: "作者が著作権を主張せず自由利用可と明記（出典ページを参照）",
    license: "自由利用可（出典ページの記載に基づく）",
    attribution: "やねうら王公式ブログ『詰将棋500万問』",
    format: "SFEN（3・5・7・9・11手詰）",
    importer: "scripts/import-tsume-sfen.mjs",
    importerVersion: "1.1.0",
    fetchedAt: null,
    checksum: null,
    enabled: true,
  },
  {
    id: "self-composed-3",
    name: "自動作成（作品）",
    sourceUrl: "",
    rights: "このアプリが自動で作成した問題（外部の著作物を含まない）",
    license: "自作",
    attribution: "shogi-analyzer 3手詰自動作成",
    format: "SFEN（3・5・7・9手詰・解答手順つき）",
    importer: "scripts/generate-tsume3.mjs",
    importerVersion: "1.0.0",
    fetchedAt: null,
    checksum: null,
    enabled: true,
  },
];

export function getTsumeProvider(id) {
  return tsumeProviders.find((provider) => provider.id === id && provider.enabled) ?? null;
}
