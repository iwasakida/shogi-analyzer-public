// @ts-expect-error Existing ESM helper is shared with the node tests.
import { playerSide } from "./next-move.mjs";

type ResultPosition = { sfen: string; move?: string; moveUsi?: string };
type KifuOutcome = "black" | "white" | "draw" | "unknown";
const endingName = "投了|切れ負け|時間切れ|反則負け|詰み|入玉宣言負け|反則勝ち|入玉宣言勝ち|千日手|持将棋|引き分け";
const endingLine = new RegExp(`^[ \\t　]*(\\d+)[ \\t　]+(${endingName})(?:[ \\t　]+\\([^\\r\\n]*\\))?[ \\t　]*\\r?$`, "gm");
const terminalName = new RegExp(`^(?:${endingName})$`);
const drawName = /^(千日手|持将棋|引き分け)$/;

export function kifuOutcome(text: string, positions?: ResultPosition[]): KifuOutcome {
  const manual = text.match(/^\*対面対局結果：(black|white|draw|ongoing|unknown)\r?$/m)?.[1];
  if (manual === "black" || manual === "white" || manual === "draw") return manual;
  if (manual) return "unknown";

  const mainline = text.split(/^[ \t　]*変化[：:]/m, 1)[0];
  const summary = mainline.match(/^[ \t　]*まで\s*\d+\s*手で\s*(先手|後手|下手|上手)の勝ち/m)?.[1];
  if (summary) return summary === "先手" || summary === "下手" ? "black" : "white";
  if (/^[ \t　]*(?:(?:\*?結果[：:]|まで\s*\d+\s*手で)\s*)?(?:千日手|持将棋|引き分け)[ \t　]*\r?$/m.test(mainline)) return "draw";

  const ending = Array.from(mainline.matchAll(endingLine)).at(-1);
  const last = positions?.at(-1);
  const savedEnding = last?.move?.trim() || "";
  const kind = ending?.[2] ?? savedEnding;
  if (!terminalName.test(kind)) return "unknown";
  if (drawName.test(kind)) return "draw";

  const turn = last?.sfen.trim().split(/\s+/)[1];
  const hasEndingTurn = !last?.moveUsi && savedEnding === kind && (turn === "b" || turn === "w");
  if (!ending && !hasEndingTurn) return "unknown";
  const startsWhite = positions?.[0]?.sfen.trim().split(/\s+/)[1] === "w"
    || /^[ \t　]*手合割[：:][ \t　]*(?:右?香落ち|角落ち|飛(?:車)?(?:香)?落ち|[二三四五六八十]+枚落ち)/m.test(mainline);
  const blackAtEnding = hasEndingTurn ? turn === "b" : (Number(ending?.[1]) % 2 === 1) !== startsWhite;
  return blackAtEnding === kind.endsWith("勝ち") ? "black" : "white";
}

export function resultForPlayer(text: string, blackName?: string, whiteName?: string, playerName = "オーナー", positions?: ResultPosition[]): "win" | "loss" | "draw" | "unknown" | undefined {
  const side = playerSide({ blackName, whiteName }, playerName);
  if (!side) return undefined;
  const outcome = kifuOutcome(text, positions);
  return outcome === "draw" || outcome === "unknown" ? outcome : outcome === side ? "win" : "loss";
}
