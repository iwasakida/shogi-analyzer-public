// 「今だけ詰将棋の作成を一定時間まわす」ための印。ファイルに終了時刻（ミリ秒）を書くと、その間は
// Macの未操作時間やスリープに関係なく、詰将棋の作成だけを続ける（.data/force-compose-until を消せば止まる）。
import { readFileSync } from "node:fs";
const file = new URL("../.data/force-compose-until", import.meta.url);
export function forceComposeActive(now = Date.now()) {
  try { return now < Number(readFileSync(file, "utf8").trim()); } catch { return false; }
}
