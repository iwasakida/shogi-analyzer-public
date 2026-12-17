// 悪手率: PCがたまに最善手以外(許容幅内)を指す。純関数のみ。
export const BLUNDER_LEVELS = [
  { id: 0, label: "なし", rate: 0, width: 0 },
  { id: 1, label: "たまに", rate: 0.1, width: 150 },
  { id: 2, label: "ときどき", rate: 0.2, width: 300 },
  { id: 3, label: "よく", rate: 0.35, width: 500 },
];
export const BLUNDER_MULTI_PV = 5;
export const BLUNDER_COOLDOWN_PLIES = 4; // 自分の手番2回分(ply差)
export const BLUNDER_OPENING_PLIES = 20;
export const BLUNDER_FLOOR_CP = -800; // PCの最善評価がこれ以下なら発動しない

export const normalizeBlunderLevel = (value) => (Number.isInteger(value) && value >= 1 && value <= 3 ? value : 0);

function hashSeed(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
// 対局ID+手数で決まる乱数列。中断再開しても同じ手番は同じ結果。
export function blunderRandom(gameId, ply) {
  let a = hashSeed(`${gameId}:${ply}`);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function blunderCooldownActive(blunderPlies, ply) {
  return (blunderPlies || []).some((p) => ply - p < BLUNDER_COOLDOWN_PLIES);
}

// 形勢連動: PC優勢なら増、劣勢なら減。
export function blunderRate(level, bestCp) {
  const base = BLUNDER_LEVELS[level].rate;
  if (bestCp <= BLUNDER_FLOOR_CP) return 0;
  if (bestCp >= 600) return Math.min(0.6, base * 1.5);
  if (bestCp >= 300) return Math.min(0.6, base * 1.25);
  if (bestCp <= -300) return base * 0.5;
  return base;
}

/**
 * candidates: [{multipv, score:{type,value}, pv:[usi...]}] (PC視点の評価値)
 * 戻り値: 緩手のUSI、または null(最善手を指す)。
 * 抽選は「許容幅内に最善手以外の候補がある局面」だけで行う。
 */
export function chooseBlunder({ candidates, level, ply, gameId, blunderPlies }) {
  level = normalizeBlunderLevel(level);
  if (!level || blunderCooldownActive(blunderPlies, ply)) return null;
  const sorted = [...(candidates || [])].sort((a, b) => a.multipv - b.multipv);
  const best = sorted[0];
  if (!best || best.multipv !== 1 || best.score?.type !== "cp" || !best.pv?.[0]) return null;
  const bestCp = best.score.value;
  if (bestCp <= BLUNDER_FLOOR_CP) return null;
  const width = BLUNDER_LEVELS[level].width * (ply < BLUNDER_OPENING_PLIES ? 0.5 : 1);
  const eligible = sorted.slice(1).flatMap((c) => {
    const move = c.pv?.[0];
    if (!move || move === best.pv[0] || c.score?.type !== "cp") return [];
    const loss = bestCp - c.score.value;
    if (loss <= 0 || loss > width || c.score.value <= BLUNDER_FLOOR_CP) return [];
    return [{ move, weight: width - loss + 1 }];
  });
  if (!eligible.length) return null;
  const rand = blunderRandom(gameId, ply);
  if (rand() >= blunderRate(level, bestCp)) return null;
  let pick = rand() * eligible.reduce((sum, c) => sum + c.weight, 0);
  for (const c of eligible) { pick -= c.weight; if (pick <= 0) return c.move; }
  return eligible[eligible.length - 1].move;
}
