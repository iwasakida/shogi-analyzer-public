// 詰め上がりから設計する作成（趣向モード、ユーザー判断 2026-11-21）。
// 長手数の作品は短い作品の前に2手ずつ足して作る（逆算）ので、詰め上がりは逆算の元の作品でほぼ決まる。
// 乱数の候補では詰め上がりの攻方の駒が3〜5枚の形が大半で（9手以上645問で2枚は12問、1枚は0問）、
// 乱数で作った単騎詰の1手詰は、玉の周りが玉方の駒で埋まっていて逆算で伸ばせなかった（60秒で29個・3手詰0問）。
// そこで、玉の逃げ道を空けたまま攻方の駒を少数（同じ種類）で置いた詰め上がりを先に作り、最後の1手を戻して1手詰にし、
// 逆算（composeBackward）で目的の手数まで伸ばす。合否は従来どおり逆算・最終確認・検証が決める（ここでは形を作るだけ）。
import { attackingSquares } from "./tsume-compose-motifs.mjs";
import { analyzeLong, composeBackward } from "./tsume-compose-long.mjs";
import { buildPosition, canonicalKey, parseSquareKey, placementOk, problemFromSfen, squareKey } from "./tsume-compose.mjs";

/**
 * 狙う詰め上がり。simple: 攻方2枚（簡素な詰め上がり）、mono: 同じ種類3〜4枚（一色詰）、lone: 1枚（単騎詰）。
 * 単騎詰は試験（3分×3回・設計1,843件）で1手詰の種が0件だったので、既定では作らない（designFinish に kind を渡せば作る）。
 */
export const SHAPE_KINDS = ["simple", "mono"];
const SIMPLE_TYPES = ["G", "G", "S", "S", "N", "L", "R", "B", "+R", "+B", "+P"];
const MONO_TYPES = ["G", "G", "G", "S", "S", "N"];
const LONE_TYPES = ["G", "S", "N", "L", "R", "B", "+R", "+B"];
const DEFENDERS = ["p", "p", "g", "s", "s", "l", "n", "b", "r", "+p"];
const SLIDERS = new Set(["R", "B", "L", "+R", "+B"]);
const UNPROMOTED = { "+R": "R", "+B": "B", "+S": "S", "+N": "N", "+L": "L", "+P": "P" };
const AROUND = [[0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const pick = (rng, items) => items[Math.floor(rng() * items.length)];
const usi = ([f, r]) => `${f}${"abcdefghi"[r - 1]}`;
const inside = (f, r) => f >= 1 && f <= 9 && r >= 1 && r <= 9;

/** 攻方の駒 piece（升 at）が target に利くか。board は他の駒の配置（遮りを見る） */
function covers(piece, at, target, board) {
  const rest = new Map(board);
  rest.delete(squareKey(...at));
  return attackingSquares(piece, target, rest).some(([f, r]) => f === at[0] && r === at[1]);
}

/**
 * 詰め上がりの局面を組み立てる。玉の隣（または桂の位置）に王手の駒を置き、玉が逃げられる升（隣の空き升と
 * 攻方の駒のある升）のうちまだ利いていない升に、利く位置へ攻方の駒を足していく。玉方は残りの駒をすべて持駒にするので、
 * 離れた王手は合駒で防がれる。そのため王手は玉に接するか桂に限る。詰みかどうかは seedsFromFinish の1手詰の確認で決まる。
 */
export function designFinish(rng, kind = pick(rng, SHAPE_KINDS)) {
  const kf = pick(rng, [1, 1, 2, 2, 3, 3, 4, 5]), kr = pick(rng, [1, 1, 2, 2, 3]), king = [kf, kr];
  const board = new Map([[squareKey(kf, kr), "k"]]);
  const limit = kind === "lone" ? 1 : kind === "simple" ? 2 : rng() < 0.7 ? 3 : 4;
  const type = pick(rng, kind === "mono" ? MONO_TYPES : kind === "lone" ? LONE_TYPES : SIMPLE_TYPES);
  // 単騎詰は玉方の駒で逃げ道を一部ふさぐ（玉の隣）。他は玉方の駒を少なくして、逃げ道の空いた形にする
  const defenders = kind === "lone" ? 1 + Math.floor(rng() * 3) : Math.floor(rng() * 2);
  for (let i = 0; i < defenders; i += 1) {
    const [df, dr] = pick(rng, AROUND), f = kf + df, r = kr + dr, piece = pick(rng, DEFENDERS);
    if (inside(f, r) && !board.has(squareKey(f, r)) && placementOk(piece, f, r)) board.set(squareKey(f, r), piece);
  }
  const near = ([f, r]) => Math.max(Math.abs(f - kf), Math.abs(r - kr));
  const attackers = [];
  const add = (piece, at) => { board.set(squareKey(...at), piece); attackers.push([piece, at]); };
  // 王手の駒: 玉に接する升か桂の位置
  const checkFrom = attackingSquares(type, king, board).filter((at) => near(at) === 1 || type === "N");
  if (!checkFrom.length) return null;
  add(type, pick(rng, checkFrom));
  for (let step = 0; step < 6; step += 1) {
    const withoutKing = new Map(board);
    withoutKing.delete(squareKey(kf, kr));
    const defender = (at) => { const piece = board.get(squareKey(...at)); return Boolean(piece) && piece !== piece.toUpperCase(); };
    const open = AROUND.map(([df, dr]) => [kf + df, kr + dr]).filter(([f, r]) => inside(f, r) && !defender([f, r]))
      .filter((sq) => !attackers.some(([piece, at]) => (at[0] !== sq[0] || at[1] !== sq[1]) && covers(piece, at, sq, withoutKing)));
    if (!open.length) return { board, hand: [], kind };
    if (attackers.length >= limit) return null;
    const target = pick(rng, open), piece = kind === "simple" && attackers.length ? pick(rng, SIMPLE_TYPES) : type;
    const spots = attackingSquares(piece, target, withoutKing).filter((at) => near(at) <= (SLIDERS.has(piece) ? 4 : 2) && !(at[0] === kf && at[1] === kr));
    if (!spots.length) return null;
    add(piece, pick(rng, spots));
  }
  return null;
}

/** 玉の隣の空き升の数（逆算で玉が来る・逃げる余地） */
export function openNeighbours(problem) {
  const [kf, kr] = parseSquareKey([...problem.board].find(([, piece]) => piece === "k")[0]);
  return AROUND.filter(([df, dr]) => inside(kf + df, kr + dr) && !problem.board.has(squareKey(kf + df, kr + dr))).length;
}

/** 詰め上がりから最後の1手（攻方の打つ・動かす手）を戻した1手詰。唯一の詰み手がその手のものだけを返す */
export function seedsFromFinish(finish, { radius = 4 } = {}) {
  const kingAt = [...finish.board].find(([, piece]) => piece === "k")?.[0];
  if (!kingAt) return [];
  const [kf, kr] = parseSquareKey(kingAt), out = [];
  const tryOne = (problem, move) => {
    const position = buildPosition(problem);
    if (!position) return;
    const result = analyzeLong(position, 1, { exact: true, minPly: 1, nodeLimit: 5000 });
    if (result.ok && result.pv[0] === move) out.push({ ...problem, solution: [move] });
  };
  for (const [at, piece] of finish.board) {
    if (piece === "k" || piece !== piece.toUpperCase()) continue;
    const square = parseSquareKey(at), rest = new Map(finish.board);
    rest.delete(at);
    // 打って詰ます（打歩詰めは指せないので歩は除く）
    if (!piece.startsWith("+") && piece !== "P") tryOne({ board: rest, hand: [piece.toLowerCase()] }, `${piece}*${usi(square)}`);
    const sources = attackingSquares(piece, square, rest).map((from) => ({ from, piece, promote: false }));
    if (UNPROMOTED[piece]) sources.push(...attackingSquares(UNPROMOTED[piece], square, rest).filter(([, r]) => r <= 3 || square[1] <= 3).map((from) => ({ from, piece: UNPROMOTED[piece], promote: true })));
    for (const { from, piece: origin, promote } of sources) {
      if (Math.max(Math.abs(from[0] - kf), Math.abs(from[1] - kr)) > radius) continue;
      const board = new Map(rest);
      board.set(squareKey(...from), origin);
      tryOne({ board, hand: [] }, `${usi(from)}${usi(square)}${promote ? "+" : ""}`);
    }
  }
  return out;
}

/**
 * 設計した詰め上がりから目的の手数（matePly）まで逆算で伸ばす。途中の手数は詰みの確認（解析）だけで、最終確認はしない。
 * 目的の手数の候補は onDeferred へ渡す（作成パイプラインの最終確認の待ち行列に入る）。
 * 1つの詰め上がりにかける時間は finishMs まで。各段で伸ばす元は perLevel 件まで（逆算の並びは加点の見込み順）。
 */
export function composeShaped(rng, matePly, stats = {}, { deadline = 0, finishMs = 10_000, perLevel = 3, onDeferred = () => {}, nodeLimit = 60_000 } = {}) {
  const bump = (name) => { stats[name] = (stats[name] || 0) + 1; };
  const finish = designFinish(rng);
  bump("shape-designs");
  if (!finish) return [];
  if (openNeighbours(finish) < (finish.kind === "lone" ? 1 : 2)) { bump("shape-closed"); return []; }
  let frontier = seedsFromFinish(finish);
  if (!frontier.length) { bump("shape-no-seed"); return []; }
  bump(`shape-seed-${finish.kind}`);
  const stop = Math.min(deadline || Infinity, Date.now() + finishMs), made = [], seen = new Set();
  for (let ply = 3; ply <= matePly && frontier.length; ply += 2) {
    const next = [];
    for (const source of frontier.slice(0, perLevel)) {
      if (Date.now() >= stop) break;
      const items = composeBackward({ board: source.board, hand: source.hand }, ply, {}, { nodeLimit: ply >= 7 ? nodeLimit : Math.min(nodeLimit, 30_000), deadline: stop,
        deferFinalization: true, maxDeferred: perLevel * 2, seen, sourceSolution: source.solution });
      for (const item of items) {
        if (!item.solution?.length) continue; // 時間切れの候補は途中の段では伸ばさない
        if (ply === matePly) {
          const shaped = { ...item, method: "shape", shape: finish.kind };
          made.push(shaped); onDeferred(shaped); bump(`shape-made-${finish.kind}`);
        } else next.push({ ...problemFromSfen(item.sfen), solution: item.solution, key: canonicalKey(problemFromSfen(item.sfen)) });
      }
    }
    if (ply < matePly) { bump(`shape-reached-${ply}`); if (!next.length) bump(`shape-stuck-${ply}`); }
    frontier = next;
  }
  return made;
}
