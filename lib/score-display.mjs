export function formatMateScore(value) {
  const mate = Number(value);
  if (!Number.isFinite(mate)) return "詰み";
  // 解析値は先手（黒）基準。正なら後手玉、負なら先手玉が詰む。
  return `${mate < 0 ? "先手" : "後手"}詰み ${Math.abs(mate)}`;
}

export function formatEngineScore(score) {
  if (!score) return "—";
  if (score.type === "mate") return formatMateScore(score.value);
  return `${score.value > 0 ? "+" : ""}${score.value}`;
}

export function invertEngineScore(score) {
  if (!score) return undefined;
  const bound = score.bound === "lowerbound" ? "upperbound" : score.bound === "upperbound" ? "lowerbound" : score.bound;
  return { ...score, value: -score.value, ...(score.bound ? { bound } : {}) };
}
