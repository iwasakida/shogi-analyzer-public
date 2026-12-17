// 実戦詰将棋（対局・プロ棋譜の局面）の長手数の詰みを、詰将棋専用エンジン（KomoringHeights）で確定する。
//
// アプリの解図器（solveTsumeIterative）は「それより短い詰みが無い」ことを全数探索で示すので、駒の多い実戦の局面では
// 9手以上をほとんど確定できない（2026-11-28 の測定: 800万局面・60秒でも9〜23手の全局面が時間切れ）。
// そのため実戦詰将棋は11手詰までしか作られていなかった。
//
// エンジンの結果のうち、次の2つが揃えばアプリの数え方（無駄合を数えない）でも手数が N に決まる
// （根拠は docs/tsume-compose/mate-engine.md の「アプリの解図器との関係」）。
//   ・そのままの局面で N 手の詰みを証明した   → アプリの手数 ≤ N（エンジンは合駒をすべて数える）
//   ・玉方の持駒をなくした局面で N-2 手以内に詰まないことを証明した → アプリの手数 ≥ N
//     （アプリが数えない無駄合は持駒を打つ合駒だけなので、持駒をなくすと手数は減るか変わらない）
import { Color } from "tsshogi";
import { listLegalMoves, validateMatePv } from "./tsume-solver.mjs";

export const PRACTICAL_MATE_VERSION = "1.0.0";

/** 玉方（手番でない側）の持駒をなくした SFEN */
export function withoutDefenderHandFor(sfen) {
  const parts = String(sfen).trim().split(/\s+/);
  const defenderIsWhite = parts[1] !== "w";
  parts[2] = (parts[2] || "-").replace(defenderIsWhite ? /\d*[a-z]/g : /\d*[A-Z]/g, "") || "-";
  return parts.join(" ");
}

/**
 * 手番の側が攻方として maxPly 手以内に詰むかを、エンジンだけで決める。
 * @param mateCheck createSyncMateCheck() の戻り値（check(sfen, { timeoutMs, maxLen })）
 * @returns
 *   { status: "nomate" }                 … maxPly 手以内に詰まない（確定）
 *   { status: "mate", distance, pv }      … ちょうど distance 手の詰み（確定。手順は validateMatePv で確かめた）
 *   null                                  … エンジンでは決められない（アプリの解図器に任せる）
 */
export function practicalEngineMate(position, { mateCheck, maxPly, timeoutMs = 3000 }) {
  if (!mateCheck || position.checked) return null;
  // 王手が1つも無ければ詰みは無い（エンジンを起動しない）
  if (!listLegalMoves(position, true, true).length) return { status: "nomate" };
  const sfen = position.sfen, bareSfen = withoutDefenderHandFor(sfen);
  const bare = mateCheck(bareSfen, { timeoutMs, maxLen: maxPly });
  if (bare?.status === "nomate") return { status: "nomate" };
  const full = mateCheck(sfen, { timeoutMs, maxLen: maxPly });
  if (full?.status !== "mate") return null;
  const distance = full.pv.length;
  if (distance % 2 !== 1 || distance > maxPly) return null;
  if (distance >= 3) {
    // 持駒なしで distance-2 手以内に詰まない（＝アプリでも distance 手より短い詰みは無い）
    const shorter = bare?.status === "mate" && bare.pv.length < distance ? bare
      : mateCheck(bareSfen, { timeoutMs, maxLen: distance - 2 });
    if (shorter?.status !== "nomate") return null;
  }
  const attacker = position.color === Color.WHITE ? Color.WHITE : Color.BLACK;
  if (!validateMatePv(sfen, full.pv, { attacker, maxPly: distance }).valid) return null;
  return { status: "mate", distance, pv: full.pv };
}
