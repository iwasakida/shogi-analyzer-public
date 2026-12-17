import { Color, Position } from "tsshogi";
import type { AnalyzedPosition } from "./analyze-kifu";

export const OPENING_RULE_VERSION = "2026-11-28.1";
export type OpeningStyle = string;
export type OpeningSide = { base: "居飛車" | "振り飛車" | "不明"; tags: string[]; evidence: { rule: string; tag: string; ply: number }[] };
export type OpeningClassification = { version: string; black: OpeningStyle; white: OpeningStyle; sides: { black: OpeningSide; white: OpeningSide } };
const initialBoard = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL";

export function classifyOpening(positions: AnalyzedPosition[]): OpeningClassification {
  const states = [Color.BLACK, Color.WHITE].map(color => ({ color, base: "不明" as OpeningSide["base"], opening: "", attack: "", castle: "", rook: color === Color.BLACK ? "28" : "82", bishop: color === Color.BLACK ? "88" : "22", left: color === Color.BLACK ? "79" : "31", right: color === Color.BLACK ? "39" : "71", path: ["39"], file: 0, count: 0, runs: new Map<string, number>(), evidence: [] as OpeningSide["evidence"], openAngle: false, angleObserved: false, thirdPawn: color === Color.BLACK ? "77" : "33", goki: false, gokiPly: 0, third: false, yagura: false, exchange: false, leftPath: ["79"] as string[], specials: [] as string[], early75: false }));
  let shared = "", combat = false;
  const pawnExchange = [false, false];
  let bishopTrade: { ply: number; square: string; actor: number; oneLoss: boolean; eligible: boolean } | undefined;
  const record = (s: typeof states[number], rule: string, tag: string, ply: number) => { if (s.evidence.at(-1)?.tag !== tag || !s.evidence.some(e => e.rule === rule && e.tag === tag)) s.evidence.push({ rule, tag, ply }); };
  const special = (s: typeof states[number], rule: string, tag: string, ply: number) => { if (!s.specials.includes(tag)) s.specials.push(tag); record(s, rule, tag, ply); };
  const standard = positions[0]?.sfen.split(" ").slice(0, 3).join(" ") === `${initialBoard} b -`;
  if (standard) for (let ply = 1; ply < Math.min(positions.length, 61); ply++) {
    const prev = positions[ply - 1], p = positions[ply], usi = p.moveUsi;
    if (!usi || !/^[1-9][a-i][1-9][a-i]\+?$|^[PLNSGBR]\*[1-9][a-i]$/.test(usi)) continue;
    const replay = Position.newBySFEN(prev.sfen);
    const legalMove = replay?.createMoveByUSI(usi);
    if (!replay || !legalMove || !replay.isValidMove(legalMove)) throw new Error(`戦型判定: ${ply}手目が不正です`);
    const wasChecked = replay.checked;
    replay.doMove(legalMove);
    if (replay.sfen.split(" ").slice(0,3).join(" ") !== p.sfen.split(" ").slice(0,3).join(" ")) throw new Error(`戦型判定: ${ply}手目の盤面が一致しません`);
    const actor = prev.sfen.split(" ")[1] === "b" ? 0 : 1, s = states[actor];
    const square = (v: string) => `${v[0]}${v.charCodeAt(1) - 96}`;
    const from = usi[1] === "*" ? "" : square(usi.slice(0, 2)), to = square(usi.slice(2, 4));
    const captured = prev.pieces[to], moving = prev.pieces[from];
    const originalSidePawn = states[1-actor].thirdPawn === to;
    const originalB = s.bishop === from;
    const firstTrade = originalB && captured?.label === "角" && states[1 - actor].bishop === to && !bishopTrade;
    const recapture = bishopTrade?.ply === ply - 1 && bishopTrade.square === to && bishopTrade.actor !== actor && !!captured && ["角", "馬"].includes(captured.label);
    if (firstTrade) for (const t of states) {
      const b = t.bishop; let f = Number(b[0]), r = Number(b[1]), open = true;
      const direction = t.color === Color.BLACK ? -1 : 1;
      for (f += direction, r += direction; f >= 1 && f <= 9 && r >= 1 && r <= 9; f += direction, r += direction) if (prev.pieces[`${f}${r}`]?.color === t.color) { open = false; break; }
      if (!t.angleObserved) t.openAngle = open;
    }
    if (firstTrade) bishopTrade = { ply, square: to, actor, oneLoss: actor === 1 && to === "88" && ["83", "84"].some(k => prev.pieces[k]?.color === Color.WHITE && prev.pieces[k]?.label === "歩"), eligible: !combat };
    for (const t of states) {
      for (const key of ["rook", "bishop", "left", "right", "thirdPawn"] as const) {
        if (t.color !== s.color && t[key] === to) t[key] = "";
        if (t.color === s.color && t[key] === from && from) t[key] = to;
      }
    }
    const norm = (key: string) => actor === 0 || !key ? key : `${10 - Number(key[0])}${10 - Number(key[1])}`;
    const get = (key: string, label: string) => { const q = actor === 0 ? key : `${10 - Number(key[0])}${10 - Number(key[1])}`; return p.pieces[q]?.color === s.color && p.pieces[q]?.label === label; };
    const rook = norm(s.rook), left = norm(s.left), right = norm(s.right);
    if (s.right === to && moving?.label === "銀" && s.path.at(-1) !== right) s.path.push(right);
    if (s.left === to && moving?.label === "銀" && s.leftPath.at(-1) !== left) s.leftPath.push(left);
    const king = Object.entries(p.pieces).find(([, q]) => q.color === s.color && ["玉", "王"].includes(q.label));
    const k = norm(king?.[0] || ""), rightKing = /^[234][789]$/.test(k), leftKing = /^[678][789]$/.test(k);
    const rightYu = k === "48" && right === "37" && get("49", "金") && rook === "29";
    const staticSupport = leftKing || get("78", "金") && ["68", "67", "77"].includes(left) || rightYu;
    const ownOpen = (() => { const b = norm(s.bishop); if (!b) return s.openAngle; let f = Number(b[0]) - 1, r = Number(b[1]) - 1; while (f >= 1 && r >= 1) { const q = actor === 0 ? `${f}${r}` : `${10-f}${10-r}`; if (p.pieces[q]?.color === s.color) return false; f--; r--; } return true; })();
    if (recapture && bishopTrade?.eligible) {
      states.forEach(t => { t.exchange = true; record(t, "O07", "角交換", ply); });
      const silverRecapture = moving?.label === "銀" && s.left === to;
      if (!shared && !states.some(t => t.yagura || t.opening === "雁木" || t.base === "振り飛車") && silverRecapture && ["77", "33", "88"].includes(to)) { shared = bishopTrade.oneLoss ? "一手損角換わり" : "角換わり"; states.forEach(t => { t.base = "居飛車"; record(t, bishopTrade!.oneLoss ? "O04" : "O03", shared, ply); }); }
    }
    const combatBefore = combat;
    if (captured && captured.label !== "歩" && !firstTrade && !recapture || usi.endsWith("+") && moving?.label === "飛") combat = true;
    // 戦いが始まった時点で玉が初期位置のまま（居玉）。嬉野流・鬼殺しなどの急戦や、相手の囲いの甘さを振り返るのに使う
    if (combat && !combatBefore) for (const t of states) {
      const home = t.color === Color.BLACK ? "59" : "51";
      if (p.pieces[home]?.color === t.color && ["玉", "王"].includes(p.pieces[home]?.label || "")) special(t, "K05", "居玉", ply);
    }
    if (combat || wasChecked) continue;
    const ownMove = Math.floor((ply + (actor === 0 ? 1 : 0)) / 2);
    // 形と手順で決まる変則・奇襲戦法（K で始まる規則）
    if (usi.startsWith("B*") && bishopTrade && bishopTrade.ply < ply && ply <= 14) special(s, "K03", "筋違い角", ply);
    if (moving?.label === "桂" && norm(from) === "89" && norm(to) === "77" && ownMove <= 4 && get("76", "歩")) special(s, "K02", "鬼殺し", ply);
    if (moving?.label === "歩" && !captured && norm(from) === "87" && norm(to) === "86" && ownMove <= 4 && get("28", "飛") && get("88", "角")) special(s, "K04", "角頭歩", ply);
    if (moving?.label === "歩" && norm(to) === "75" && ownMove <= 3) s.early75 = true;
    if (s.rook === to && captured?.label === "歩" && norm(to) === "24" && norm(from)[0] === "2") pawnExchange[actor] = true;
    const bothStatic = states.every(t => t.base !== "振り飛車");
    const otherPawn = actor === 0 ? "85" : "25", otherGold = actor === 0 ? "32" : "78";
    if (bothStatic && !shared && !states.some(t => t.yagura || t.opening === "雁木") && pawnExchange[actor] && prev.pieces[otherPawn]?.label === "歩" && get("78", "金") && p.pieces[otherGold]?.label === "金") { shared = "相掛かり"; states.forEach(t => { t.base = "居飛車"; record(t, "O02", shared, ply); }); }
    if (bothStatic && pawnExchange.every(Boolean) && s.rook === to && norm(from) === "24" && norm(to) === "34" && captured?.label === "歩" && captured.color !== s.color && originalSidePawn && !["角換わり", "一手損角換わり"].includes(shared)) { shared = "横歩取り"; states.forEach(t => { t.base = "居飛車"; record(t, "O01", shared, ply); }); }
    const f = Number(rook[0]);
    const homeRook = /^[2-8][789]$/.test(rook) && get(rook, "飛");
    s.count = homeRook ? (f === s.file ? s.count + 1 : 1) : 0; s.file = f;
    const advanced = get(`${f}6`, "歩") || get(`${f}5`, "歩");
    const ishida = s.third && rook === "76" && get("75", "歩");
    const gokiShape = rook === "58" && get("56", "歩") && get("76", "歩") && ownOpen;
    if (homeRook && f === 7) s.third = true;
    if (homeRook && f === 5 && s.yagura && states[1 - actor].base === "居飛車") { s.base = "居飛車"; s.opening = "矢倉中飛車"; record(s, "O13", s.opening, ply); }
    else if (!["相掛かり", "横歩取り"].includes(shared) && (s.count >= 3 && homeRook || ishida || gokiShape)) {
      if (f <= 4 && homeRook && staticSupport) { s.base = "居飛車"; record(s, "B01", s.base, ply); }
      else if (f >= 5 && (f === 5 ? advanced && rightKing || gokiShape : advanced || rightKing || ishida)) { if (["角換わり", "一手損角換わり"].includes(shared)) shared = ""; s.base = "振り飛車"; s.opening = ({5:"中飛車",6:"四間飛車",7:"三間飛車",8:"向かい飛車"} as Record<number,string>)[f] || ""; record(s, `B0${f === 5 ? 2 : f === 6 ? 3 : f === 7 ? 4 : 5}`, s.opening, ply); if (!s.angleObserved) { s.openAngle = ownOpen; s.angleObserved = true; if (ownOpen) record(s, "O08", "角道オープン", ply); } }
    }
    if (s.base === "振り飛車" && gokiShape && !s.goki) { s.goki = true; s.gokiPly = ply; }
    const stable = (tag: string, condition: boolean) => { const n = condition ? (s.runs.get(tag) || 0) + 1 : 0; s.runs.set(tag, n); return n >= 2; };
    if (stable("石田流", s.base === "振り飛車" && ishida)) { s.opening = "三間飛車"; record(s, "O09", "石田流", ply); }
    if (left === "57" && s.leftPath.join(",").startsWith("79,68,57") && ownMove <= 5 && s.base !== "振り飛車" && get("28", "飛") && get("77", "歩") && get("88", "角")) special(s, "K01", "嬉野流", ply);
    const yagura = !s.exchange && left === "77" && get("78", "金") && get("66", "歩") && get("76", "歩");
    const gangi = !s.exchange && left === "67" && get("66", "歩") && get("78", "金") && ["57", "47"].includes(right) && get("58", "金");
    if (s.base === "居飛車" && stable("矢倉", yagura) && !shared) { s.yagura = true; s.opening = "矢倉"; record(s, "O05", "矢倉", ply); }
    if (s.base === "居飛車" && stable("雁木", gangi) && !shared) { s.opening = "雁木"; s.castle = "雁木"; record(s, "O06", "雁木", ply); }
    for (const [rule, tag, condition] of [
      ["O11", "袖飛車", s.base === "居飛車" && homeRook && f === 3 && (advanced || right === "46")],
      ["O12", "右四間飛車", s.base === "居飛車" && homeRook && f === 4 && advanced && ["57","56"].includes(right)],
      ["A01", "棒銀", s.base === "居飛車" && f === 2 && right === "26" && (get("25","歩") || get("24","歩") || pawnExchange[actor]) && (s.path.join(",").includes("39,38,27,26") || states[1-actor].base === "振り飛車" && s.path.join(",").includes("37,26"))],
      ["A02", "早繰り銀", s.base === "居飛車" && ["角換わり", "一手損角換わり", "相掛かり"].includes(shared) && right === "46" && s.path.join(",").includes("38,37,46") && (get("36","歩") || get("35","歩"))],
      ["A03", "腰掛け銀", right === "56" && s.path.includes("47") && get("57","歩")],
      ["A04", "4六銀左急戦", s.base === "居飛車" && states[1-actor].base === "振り飛車" && left === "46" && s.leftPath.includes("57")],
    ] as const) if (stable(tag, Boolean(condition))) { s.attack = tag; record(s, rule, tag, ply); }
    const goldNear = (sq: string) => Object.entries(p.pieces).some(([q, piece]) => piece.color === s.color && piece.label === "金" && Math.max(Math.abs(Number(norm(q)[0])-Number(sq[0])), Math.abs(Number(norm(q)[1])-Number(sq[1]))) === 1);
    for (const [rule, tag, condition] of [
      ["C01","金矢倉", k === "88" && left === "77" && get("78","金") && get("67","金")],
      ["C03","美濃囲い", k === "28" && get("38","銀") && get("58","金") && get("49","金")],
      ["C04","穴熊", (k === "19" && get("18","香") && get("28","銀") || k === "99" && get("98","香") && get("88","銀")) && goldNear(k === "19" ? "28" : "88")],
      ["C05","右玉", s.base === "居飛車" && rightYu],
      ["C06","片美濃囲い", k === "28" && get("38","銀") && get("49","金") && !get("58","金") && !get("47","金")],
      ["C07","高美濃囲い", k === "28" && get("38","銀") && get("49","金") && get("47","金")],
      ["C08","銀冠", k === "28" && get("27","銀") && get("38","金")],
      ["C09","左美濃", k === "88" && get("78","銀") && get("69","金")],
      ["C10","天守閣美濃", k === "87" && get("88","角") && get("78","銀")],
      ["C11","舟囲い", states[1-actor].base === "振り飛車" && k === "78" && get("69","金") && get("58","金")],
      ["C12","エルモ囲い", k === "78" && get("79","金") && get("68","銀")],
      ["C13","ミレニアム囲い", k === "89" && get("77","桂") && get("78","銀")],
      ["C14","銀矢倉", k === "88" && get("77","銀") && get("67","銀") && get("78","金")],
      ["C15","アヒル囲い", states[1-actor].base !== "居飛車" && k === "58" && get("78","金") && get("68","銀") && get("48","銀") && get("38","金")],
      ["C16","中住まい", k === "58" && get("78","金") && get("38","金") && !(get("68","銀") && get("48","銀"))],
    ] as const) if (stable(tag, Boolean(condition))) { s.castle = tag; record(s, rule, tag, ply); }
    // 穴熊は玉の位置で居飛車穴熊（9九）と振り飛車穴熊（1九）を分ける。どちらの場合も「穴熊」は残す
    if (s.castle === "穴熊" && ["99","19"].includes(k)) special(s, k === "99" ? "K06" : "K07", k === "99" ? "居飛車穴熊" : "振り飛車穴熊", ply);
    if (s.castle === "アヒル囲い" && get("28","飛")) special(s, "K08", "アヒル戦法", ply);
  }
  const sides = states.map(s => {
    // 嬉野流は居飛車の戦法。5七銀の時点では飛車を振る前でも、最後に振り飛車になった側からは外す
    if (s.base === "振り飛車") s.specials = s.specials.filter(tag => tag !== "嬉野流");
    if (s.goki && states[1-states.indexOf(s)].base === "居飛車") record(s, "O10", "ゴキゲン中飛車", s.gokiPly);
    const extras = s.base === "振り飛車" ? [s.opening === "三間飛車" && s.early75 ? "早石田" : "", s.exchange ? "角交換振り飛車" : "", s.openAngle ? "角道オープン" : "", s.evidence.some(e=>e.tag === "石田流") && s.opening === "三間飛車" ? "石田流" : "", s.goki && states[1-states.indexOf(s)].base === "居飛車" ? "ゴキゲン中飛車" : "", states.every(t=>t.base === "振り飛車") ? "相振り飛車" : ""] : [];
    const tags = Array.from(new Set([s.base, shared || s.opening, ...extras, s.attack, s.castle, ...s.specials].filter(Boolean))).slice(0, 12);
    return { base:s.base, tags, evidence:s.evidence };
  });
  return { version: OPENING_RULE_VERSION, black:sides[0].tags.join("・"), white:sides[1].tags.join("・"), sides:{black:sides[0],white:sides[1]} };
}

/** タグの種類。対戦レポートで「戦型」「戦法」「囲い」「変則・奇襲」に分けて成績を見るために使う */
export const OPENING_TAG_CATEGORY: Record<string, "戦型" | "戦法" | "囲い" | "変則・奇襲"> = Object.fromEntries([
  ...["中飛車", "四間飛車", "三間飛車", "向かい飛車", "矢倉中飛車", "角換わり", "一手損角換わり", "相掛かり", "横歩取り", "矢倉", "雁木", "相振り飛車", "ゴキゲン中飛車", "角交換振り飛車", "角道オープン", "石田流", "早石田", "右四間飛車", "袖飛車", "角交換"].map(tag => [tag, "戦型"] as const),
  ...["棒銀", "早繰り銀", "腰掛け銀", "4六銀左急戦"].map(tag => [tag, "戦法"] as const),
  ...["金矢倉", "美濃囲い", "穴熊", "右玉", "片美濃囲い", "高美濃囲い", "銀冠", "左美濃", "天守閣美濃", "舟囲い", "エルモ囲い", "ミレニアム囲い", "銀矢倉", "アヒル囲い", "中住まい", "居飛車穴熊", "振り飛車穴熊"].map(tag => [tag, "囲い"] as const),
  ...["嬉野流", "鬼殺し", "筋違い角", "角頭歩", "アヒル戦法", "居玉"].map(tag => [tag, "変則・奇襲"] as const),
]);
