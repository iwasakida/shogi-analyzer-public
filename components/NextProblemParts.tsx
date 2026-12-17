"use client";
// 次の一手の3つの問題形式（棋譜からの問題・好手問題・必死問題）で共通に使う部品（2026-11-28）。
// ユーザー依頼「同じ次の一手問題の中で機能やデザインや平仄があっていません。平仄を合わせてください」。
// 見た目は app/globals.css の .next-question・.next-replay-nav・.tsume-hint。
import type { ReactNode } from "react";
import { Position, Square } from "tsshogi";
import { displayPv } from "../lib/shogi-notation";

const PIECE_NAMES: Record<string, string> = { pawn: "歩", lance: "香", knight: "桂", silver: "銀", gold: "金", bishop: "角", rook: "飛", king: "玉", promPawn: "と", promLance: "成香", promKnight: "成桂", promSilver: "成銀", horse: "馬", dragon: "龍" };
const UNPROMOTED: Record<string, string> = { promPawn: "pawn", promLance: "lance", promKnight: "knight", promSilver: "silver", horse: "bishop", dragon: "rook" };
export const sideName = (side: string) => (side === "white" ? "後手" : "先手");

/** 相手の直前の手を「△４五歩と指した」のように表す。動かした駒は、出題局面で移動先にある駒から求める */
export function previousMoveText(sfen: string, side: string, usi?: string) {
  const match = /([1-9])([a-i])\+?$/.exec(usi || "");
  if (!usi || !match) return "";
  const file = Number(match[1]), rank = "abcdefghi".indexOf(match[2]) + 1;
  const mark = side === "white" ? "▲" : "△";
  const place = `${"１２３４５６７８９"[file - 1]}${"一二三四五六七八九"[rank - 1]}`;
  const type = Position.newBySFEN(sfen)?.board.at(new Square(file, rank))?.type;
  if (!type) return `${mark}${place}と指した`;
  if (usi.includes("*")) return `${mark}${place}${PIECE_NAMES[type]}と打った`;
  if (usi.endsWith("+")) return `${mark}${place}${PIECE_NAMES[UNPROMOTED[type] || type]}成と指した`;
  return `${mark}${place}${PIECE_NAMES[type] || ""}と指した`;
}

/** 問題文。出典、「△４五歩と指した局面。先手の次の一手は？」、解く前の一言 */
export function NextQuestion({ source, sfen, side, previousMove, situation }: { source: ReactNode; sfen: string; side: string; previousMove?: string; situation?: string }) {
  const previous = previousMoveText(sfen, side, previousMove);
  return <div className="next-question">
    <p className="next-question-source">{source}</p>
    <p className="next-question-prompt"><b>{previous ? `${previous}局面。` : ""}{sideName(side)}の次の一手は？</b></p>
    {situation && <p className="next-question-situation">{situation}</p>}
  </div>;
}

/** ヒントの候補手の一覧。盤上の矢印と同じ3手を、順不同で文字でも示す */
export function HintNote({ sfen, moves }: { sfen: string; moves: string[] }) {
  if (!moves.length) return null;
  return <p role="status" className="tsume-hint">ヒント：{moves.map((usi) => displayPv(sfen, [usi])[0] || usi).join("　")}（順不同）。この中に正解があります。</p>;
}

export function AnswerRevealNotice() {
  return <section role="status" className="next-result-card unknown"><strong><span aria-hidden="true">↓ </span>解答</strong></section>;
}

/** 読み筋の再生。〈 〉と ← → キーで1手ずつ動かす */
export function ReplayNav({ label, index, total, move, onStep, className = "" }: { label: string; index: number; total: number; move?: string; onStep: (delta: -1 | 1) => void; className?: string }) {
  return <nav className={`next-replay-nav ${className}`} aria-label="読み筋の再生">
    <button type="button" aria-label="読み筋を1手戻る" aria-keyshortcuts="ArrowLeft" disabled={index <= 0} onClick={() => onStep(-1)}>〈</button>
    <span>{label} · {index} / {total}手{move && <strong>{move}</strong>}</span>
    <button type="button" aria-label="読み筋を1手進む" aria-keyshortcuts="ArrowRight" disabled={index >= total} onClick={() => onStep(1)}>〉</button>
  </nav>;
}
