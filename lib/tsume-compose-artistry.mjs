// 詰将棋としての面白さの加点（2026-11-20）。古典の傑作4局から抜き出した「変わった盤面」と「手順の妙」を点にする。
//
// 手本にした古典（docs/tsume-compose/classics-2026-11-20.md に局面・手順・分析）:
//   1. 1916年『詰将棋精選』作者不詳: 三段目に攻方の歩9枚が一列、玉方は玉だけ、持駒は角と香4枚。11手詰。
//      香を次々に打ち、角を成り捨てて玉を端まで追い回す。
//   2. 江戸中期『懐中象戯早伝授』作者不詳: 玉の両脇に玉方の銀（左右対称）、と金、遠くの角。3手詰。
//      ▲5二と・▲4二銀打などもっともらしい王手がある中で、▲5二角成と空いた升に成って捨てる意外性（空成り）。
//      角のままでは王手にならないので成るしかないが、取られる升に成る手は見えにくい。
//   3. 作者・出典の表示なし: 玉方の桂3枚が一列、持駒なし（盤上の駒だけで詰ます）。
//   4. 1707年『象戯綱目』第4巻第6番 小原大介作: 飛2枚・角2枚が玉の周りに集まる。23手詰。
//      角成で飛を取り、取った飛を打つ。合駒を挟み、玉を5二から1一まで追う。
//
// 2026-11-21 追加（docs/tsume-compose/classics-2026-11-21.md）: 古典の傑作と詰将棋の趣向の分類（象形曲詰・あぶりだし・一色詰・煙詰・
// 単騎詰・限定打・合駒趣向・馬鋸／竜追い）から、自動作成の作品で判定できるものを足した。
//   - 手順の妙: 限定打（遠打）、中合・移動合、同じ駒で追う（竜追い・鋸の芽）
//   - 詰め上がりの形（最大2点）: 単騎詰、一色詰、駒が消える（煙詰の芽）
// 作品は唯一解（本手順の攻方の手はどれも余詰めがないことを検証済み）なので、遠くに打った駒は近くに打っても詰まない（限定打）。
//
// 盤面の形（初形）と手順の妙は、それぞれ最大3点。既存の採点項目（捨て駒・不成・空き王手・取った駒を打つなど）とは重ねない。
import { Color, Square } from "tsshogi";
const LINE_DROP = new Set(["rook", "bishop", "lance"]);
const BASE = { promPawn: "pawn", promLance: "lance", promKnight: "knight", promSilver: "silver", dragon: "rook", horse: "bishop" };
const gap = (a, b) => Math.max(Math.abs(a.file - b.file), Math.abs(a.rank - b.rank));
/** a と b の間（両端を除く）に c があるか（同じ筋・段・斜めの線上） */
const between = (a, b, c) => { const df = Math.sign(b.file - a.file), dr = Math.sign(b.rank - a.rank), n = gap(a, b);
  if (!(a.file + df * n === b.file && a.rank + dr * n === b.rank)) return false;
  for (let i = 1; i < n; i += 1) if (a.file + df * i === c.file && a.rank + dr * i === c.rank) return true; return false; };
import { attackerChecks, buildPosition, defenderReplies } from "./tsume-compose.mjs";

export const ARTISTRY_VERSION = "1.1.0";
const sq = (at) => at.split(",").map(Number);
const MAJOR = { r: "rook", "+r": "rook", b: "bishop", "+b": "bishop" };
const isDrop = (move) => !(move.from instanceof Square);

/** 初形の形の点。problem は { board: Map("筋,段" → 駒), hand: 攻方の持駒 } */
export function boardShape(problem) {
  const tags = [], points = { 並び: 0, 対称: 0, 大駒: 0, 持駒: 0, 玉方: 0 };
  const pieces = [...problem.board].filter(([, piece]) => piece !== "k");
  // 同じ側・同じ種類の駒が縦か横に3枚以上連続して並ぶ（精選の歩9枚、桂の問題の桂3枚）
  let run = 0;
  for (const [at, piece] of pieces) {
    const [file, rank] = sq(at);
    for (const [df, dr] of [[1, 0], [0, 1]]) {
      if (problem.board.get(`${file - df},${rank - dr}`) === piece) continue; // 並びの端からだけ数える
      let length = 1;
      while (problem.board.get(`${file + df * length},${rank + dr * length}`) === piece) length += 1;
      run = Math.max(run, length);
    }
  }
  if (run >= 3) { tags.push("駒の並び"); points.並び = run >= 5 ? 2 : 1; }
  // 玉の筋を軸に左右対称（盤全体なら2点、玉の周り2升以内なら1点）。駒が2枚以上あるときだけ
  const king = [...problem.board].find(([, piece]) => piece === "k");
  if (king && pieces.length >= 2) {
    const [kingFile, kingRank] = sq(king[0]);
    const mirrored = ([at, piece]) => { const [file, rank] = sq(at); return problem.board.get(`${2 * kingFile - file},${rank}`) === piece; };
    const near = pieces.filter(([at]) => { const [file, rank] = sq(at); return Math.max(Math.abs(file - kingFile), Math.abs(rank - kingRank)) <= 2; });
    if (pieces.every(mirrored)) { tags.push("左右対称"); points.対称 = 2; }
    else if (near.length >= 2 && near.every(mirrored)) { tags.push("玉の周りが左右対称"); points.対称 = 1; }
  }
  // 大駒: 飛2枚・角2枚がすべて盤上（綱目）、または攻方が同じ大駒を2枚とも盤上に置く。
  // 玉方の大駒は自動作成で壁や合駒止めによく使われる（作品800問の約2割）ので、片側だけの対は数えない。
  const majors = { rook: 0, bishop: 0 }, attackerMajors = { rook: 0, bishop: 0 };
  for (const [, piece] of pieces) { const type = MAJOR[piece.toLowerCase()]; if (type) { majors[type] += 1; if (piece !== piece.toLowerCase()) attackerMajors[type] += 1; } }
  if (majors.rook === 2 && majors.bishop === 2) { tags.push("大駒4枚"); points.大駒 = 2; }
  else if (attackerMajors.rook === 2 || attackerMajors.bishop === 2) { tags.push("攻方の大駒の対"); points.大駒 = 1; }
  // 持駒: 同じ種類を3枚以上持つ（精選の香4枚）。持駒なしは長手数のときだけ数える（artistry で手数を見て加える）
  const counts = {};
  for (const type of problem.hand) counts[type] = (counts[type] || 0) + 1;
  if (Object.values(counts).some((count) => count >= 3)) { tags.push("同じ持駒が3枚以上"); points.持駒 = 1; }
  // 玉方の駒が玉だけ（攻方の駒が盤上に3枚以上あるとき）
  if (pieces.length >= 3 && pieces.every(([, piece]) => piece !== piece.toLowerCase())) { tags.push("玉方は玉だけ"); points.玉方 = 1; }
  return { score: Math.min(3, Object.values(points).reduce((sum, value) => sum + value, 0)), tags };
}

/** 手順の妙の点。pv は USI の本手順 */
export function moveArt(problem, pv, options, { firstFar = true, countPlausible = true } = {}) {
  const tags = [], position = buildPosition(problem, options);
  if (!position || !pv?.length) return { score: 0, tags, plausible: 0 };
  const drops = {}, kingPath = [];
  let emptyPromotion = false, farDrop = false, interpose = null;
  // 攻方の駒の動きを升で追い、同じ1枚が何回動いたかを数える（打った駒は新しい1枚）
  const ids = new Map(), moved = new Map(); let nextId = 0;
  const keyOf = (square) => `${square.file},${square.rank}`;
  const initial = countPieces(position);
  const start = position.board.findKing(Color.WHITE);
  const plausible = countPlausible ? plausibleChecks(position, pv[0]) : 0;
  for (let i = 0; i < pv.length; i += 1) {
    const move = position.createMoveByUSI(pv[i]);
    if (!move || !position.isValidMove(move)) break;
    const next = pv[i + 1] ? (() => { position.doMove(move); const reply = position.createMoveByUSI(pv[i + 1]); position.undoMove(move); return reply; })() : null;
    if (i % 2 === 0) {
      if (isDrop(move)) drops[move.pieceType] = (drops[move.pieceType] || 0) + 1;
      // 限定打（遠打）: 飛・角・香を玉から2升以上離して打つ。間の升に打っても王手になるが、唯一解なので詰まない
      if (isDrop(move) && LINE_DROP.has(move.pieceType) && gap(move.to, position.board.findKing(Color.WHITE)) >= 2 && (i > 0 || firstFar)) farDrop = true;
      const id = isDrop(move) ? nextId++ : (ids.get(keyOf(move.from)) ?? nextId++);
      if (!isDrop(move)) { ids.delete(keyOf(move.from)); moved.set(id, { count: (moved.get(id)?.count || 0) + 1 }); }
      ids.set(keyOf(move.to), id);
      const captured = next && !isDrop(next) && next.to.file === move.to.file && next.to.rank === move.to.rank;
      // 空成りの捨て駒（懐中の▲5二角成、精選の▲8一角成）: 駒を取らずに空いた升へ成り、すぐ取られる。
      // 成らなければ王手にならないので、取られるのに成る手が見えにくい。成らないと指せない手（行き所のない駒）は数えない。
      if (captured && !isDrop(move) && move.promote && !position.board.at(move.to)) {
        const plain = position.createMove(move.from, move.to);
        if (plain && position.isValidMove(plain)) { position.doMove(plain); const checks = position.checked; position.undoMove(plain); if (!checks) emptyPromotion = true; }
      }
    } else {
      if (!isDrop(move) && position.board.at(move.from)?.type === "king") kingPath.push(move.to);
      // 中合・移動合: 飛び駒の王手を、玉から離れた升で受ける（打つなら中合、盤上の駒を動かすなら移動合）
      const king = position.board.findKing(Color.WHITE);
      const checkers = position.listAttackers(king).filter((at) => position.board.at(at)?.color === Color.BLACK);
      if (checkers.length === 1 && gap(move.to, king) >= 2 && between(king, checkers[0], move.to)
        && (isDrop(move) || (position.board.at(move.from)?.type !== "king" && !position.board.at(move.to)))) interpose ||= isDrop(move) ? "中合" : "移動合";
      ids.delete(keyOf(move.to)); // 取られた攻方の駒
    }
    position.doMove(move);
  }
  let score = 0;
  // 同じ種類の駒を3回以上打つ（精選の香の連打）
  if (Object.values(drops).some((count) => count >= 3)) { tags.push("同じ駒の連打"); score += 1; }
  // 玉を追い回す（玉が5回以上動く。精選は5回）、または初形から4升以上離れた所まで動かす（綱目の5二→1一）
  const far = kingPath.some((to) => Math.max(Math.abs(to.file - start.file), Math.abs(to.rank - start.rank)) >= 4);
  if (kingPath.length >= 5 || far) { tags.push(far ? "玉の大移動" : "玉の追い回し"); score += 1; }
  if (emptyPromotion) { tags.push("空成りの捨て駒"); score += 2; }
  if (farDrop) { tags.push("限定打"); score += 1; }
  if (interpose) { tags.push(interpose); score += 1; }
  // 同じ駒で追う（竜追い・馬鋸の芽）: 攻方の同じ1枚が3回以上動く（作品の9手以上645問で最多は3回・2問。4回以上は0問）
  const chaser = [...moved.values()].find((entry) => entry.count >= 3);
  if (chaser) { tags.push("同じ駒で追う"); score += 1; }
  const finish = finishShape(position, initial, pv.length);
  if (plausible >= PLAUSIBLE_MIN) tags.push("もっともらしい王手");
  return { score: Math.min(3, score), tags: [...tags, ...finish.tags], plausible, finish: finish.score };
}

/** 盤上の駒数（玉を除く）と、攻方の駒の種類（成駒は元の駒）。攻方の玉は詰将棋では置かない約束なので数えない */
function countPieces(position) {
  let all = 0; const attacker = [];
  for (let file = 1; file <= 9; file += 1) for (let rank = 1; rank <= 9; rank += 1) {
    const piece = position.board.at(new Square(file, rank));
    if (!piece || piece.type === "king") continue;
    all += 1; if (piece.color === Color.BLACK) attacker.push(BASE[piece.type] || piece.type);
  }
  return { all, attacker };
}

/**
 * 詰め上がりの形（最大2点）。詰将棋の趣向の分類で「詰め上がりに狙いのある作品」とされるもの。
 *   - 単騎詰 +2: 詰め上がりの攻方の駒が1枚だけ（詰め上がりの駒数は少ないほど美しい）
 *   - 簡素な詰め上がり +1: 5手以上で、詰め上がりの攻方の駒が2枚
 *   - 一色詰 +1: 詰め上がりの攻方の駒が3枚以上で、すべて同じ種類（4金詰など）
 *   - 駒が消える +1: 初形に盤上10枚以上あった駒が、詰め上がりで半分以下になる（煙詰の芽）
 */
function finishShape(position, initial, plies) {
  const final = countPieces(position), tags = [];
  let score = 0;
  if (final.attacker.length === 1) { tags.push("単騎詰"); score += 2; }
  else if (final.attacker.length === 2 && plies >= 5) { tags.push("簡素な詰め上がり"); score += 1; }
  else if (final.attacker.length >= 3 && new Set(final.attacker).size === 1) { tags.push("一色詰"); score += 1; }
  if (initial.all >= 10 && final.all * 2 <= initial.all) { tags.push("駒が消える"); score += 1; }
  return { score: Math.min(2, score), tags };
}

/**
 * もっともらしい王手（懐中の▲5二と・▲4二銀打・▲6二銀打など）: 初手で本手順以外に指せる王手のうち、
 * 玉方の応手が1通りに限られる（いかにも決まりそうに見える）もの。作品は唯一解なので、これらはどれも詰まない。
 * 3つ以上あれば紛れ +1。応手2通り以下まで含めると作品800問の71%が該当し、1通りに限ると33%（懐中は3つ）。
 */
const PLAUSIBLE_MIN = 3;
export function plausibleChecks(position, solutionFirst) {
  let count = 0;
  for (const move of attackerChecks(position)) {
    if (move.usi === solutionFirst) continue;
    position.doMove(move, { ignoreValidation: true });
    const answers = defenderReplies(position).length;
    position.undoMove(move);
    if (answers === 1) count += 1;
  }
  return count;
}

/** 盤面の形と手順の妙をまとめて返す（採点の points に「盤面の形」「手順の妙」として加える） */
export function artistry(problem, pv, options, artOptions) {
  const shape = boardShape(problem), art = moveArt(problem, pv, options, artOptions);
  // もっともらしい王手は「紛れ」に加える（既存の紛れは王手の数だけを見ている）
  // 持駒なし（盤上の駒だけで詰ます）は7手以上のときだけ。短い手数では自動作成でよく出る（作品800問の約2割）
  if (!problem.hand.length && (pv?.length || 0) >= 7) { shape.tags.push("持駒なし"); shape.score = Math.min(3, shape.score + 1); }
  return { points: { 盤面の形: shape.score, 手順の妙: art.score, 紛れ: art.plausible >= PLAUSIBLE_MIN ? 1 : 0, 詰め上がりの形: art.finish || 0 }, tags: [...shape.tags, ...art.tags] };
}
