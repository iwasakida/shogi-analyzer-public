// 詰将棋のタグを採点の加点項目ごとにまとめる（問題一覧の検索用、ユーザー判断 2026-11-22）。
// タグは採点（lib/tsume-compose.mjs の scoreProblem・lib/tsume-compose-long.mjs の scoreLong・
// lib/tsume-compose-techniques.mjs・lib/tsume-compose-artistry.mjs）が加点項目ごとに付けたもの。
// 採点は自動作成の作品だけなので、古典・実践の問題にはタグがない。
export const TSUME_TAG_GROUPS = [
  { id: "finish", label: "詰め上がりの形", tags: ["単騎詰", "簡素な詰め上がり", "一色詰", "駒が消える", "玉が逃げる", "盤上駒で詰み", "伏線回収", "鮮やかな収束"] },
  { id: "sequence", label: "手順の妙", tags: ["限定打", "中合", "移動合", "同じ駒で追う", "空成りの捨て駒", "同じ駒の連打", "玉の大移動", "玉の追い回し", "玉方の駒の誘導", "退路封鎖", "打ち換え", "原形復帰", "玉方の妙防", "合駒が再び動く", "引き・離れ手", "ライン開通", "少ない駒で主題"] },
  { id: "board", label: "盤面の形", tags: ["駒の並び", "左右対称", "玉の周りが左右対称", "大駒4枚", "攻方の大駒の対", "同じ持駒が3枚以上", "玉方は玉だけ", "持駒なし"] },
  { id: "misdirection", label: "紛れ", tags: ["もっともらしい王手", "非単純紛れ", "同種駒の二択", "応手で詰め方が変わる", "先に指すと取られる"] },
  { id: "technique", label: "手筋・意外性", tags: ["捨て駒", "大駒の捨て駒", "連続の捨て駒", "遠くからの大駒の捨て駒", "大駒の成り捨て", "両王手", "空き王手", "不成", "打歩詰め回避の不成", "打歩詰め回避", "打歩詰め打開", "打歩詰打開", "限定合", "合駒", "取った駒を打つ", "離し打ち", "遠くからの王手", "捨てた駒の元の升で詰む"] },
  { id: "final", label: "最後の一手", tags: ["飛打ちで詰み", "角打ちで詰み", "金打ちで詰み", "銀打ちで詰み", "桂打ちで詰み", "香打ちで詰み", "歩打ちで詰み"] },
  { id: "penalty", label: "減点", tags: ["初手駒取り", "最終手の別解", "変化の駒余り", "緩い手が多い", "大駒突撃連打", "隣接打ちのみ", "隣接金銀打ち収束"] },
];

const GROUP_OF = new Map(TSUME_TAG_GROUPS.flatMap((group) => group.tags.map((tag) => [tag, group.id])));

/** タグの加点項目（どれにも当たらなければ "other"） */
export function tsumeTagGroup(tag) {
  return GROUP_OF.get(tag) || "other";
}

/** { tag: count } を加点項目ごとに並べる。どれにも当たらないタグは「その他」にまとめる */
export function groupTsumeTags(counts) {
  const groups = TSUME_TAG_GROUPS.map((group) => ({ id: group.id, label: group.label, tags: group.tags.filter((tag) => counts[tag]).map((tag) => ({ tag, count: counts[tag] })) }));
  const other = Object.keys(counts).filter((tag) => !GROUP_OF.has(tag)).sort().map((tag) => ({ tag, count: counts[tag] }));
  return [...groups, { id: "other", label: "その他", tags: other }].filter((group) => group.tags.length);
}
