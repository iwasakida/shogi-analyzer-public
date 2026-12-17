export type StrengthMoves = { moves: number; bad: number; loss: number };
type StrengthMetrics = {
  phases: StrengthMoves[];
  phaseQuality: { points: number; moves: number }[];
  punish: [number, number];
  led: boolean;
  fellBehind: boolean;
  recovered: boolean;
  won: boolean;
  ended: boolean;
};
export type StrengthGame = {
  time: { key: string; label: string; seconds: number | null };
  status: "pending" | "complete" | "failed";
  metrics: StrengthMetrics | null;
};
export type StrengthReport = {
  samples: StrengthGame[];
  progress: { pending: number; complete: number; failed: number };
  undated: number;
  hasPlayerName: boolean;
};

const evaluationLossPerPoint = [1, 2.5, 2.5];
export function scoreStrengthLoss(loss: number, phase: number) {
  return Math.max(0, 100 - Math.max(0, loss) / evaluationLossPerPoint[phase]);
}

export const strengthAxes: readonly { label: string; unit: string; lowerIsBetter?: boolean }[] = [
  { label: "序盤", unit: "点" },
  { label: "中盤", unit: "点" },
  { label: "終盤", unit: "点" },
  { label: "勝ち切り率", unit: "%" },
  { label: "粘る力", unit: "%" },
  { label: "咎める力", unit: "%" },
  { label: "全体の悪手率", unit: "%", lowerIsBetter: true },
  { label: "平均形勢損失", unit: "ポイント", lowerIsBetter: true },
];

const emptyMoves = (): StrengthMoves => ({ moves: 0, bad: 0, loss: 0 });
function addMoves(total: StrengthMoves, moves: StrengthMoves) {
  total.moves += moves.moves;
  total.bad += moves.bad;
  total.loss += moves.loss;
  return total;
}

export function summarizeStrength(games: StrengthGame[]) {
  const phases = Array.from({ length: 3 }, emptyMoves);
  const scores = Array.from({ length: 3 }, () => ({ count: 0, total: 0 }));
  const ratios = Array.from({ length: 3 }, () => ({ count: 0, total: 0 }));
  let completed = 0;
  for (const game of games) {
    const m = game.metrics;
    if (!m) continue;
    completed += 1;
    m.phases.forEach((moves, index) => addMoves(phases[index], moves));
    m.phaseQuality.forEach(({ points, moves }, index) => {
      scores[index].count += points / 100;
      scores[index].total += moves;
    });
    if (m.led && m.ended) { ratios[0].total += 1; ratios[0].count += Number(m.won); }
    if (m.fellBehind) { ratios[1].total += 1; ratios[1].count += Number(m.recovered); }
    ratios[2].total += m.punish[1];
    ratios[2].count += m.punish[0];
  }
  const axes = scores.concat(ratios);
  return {
    games: games.length, completed, phases, axes, all: phases.reduce(addMoves, emptyMoves()),
  };
}

export const strengthPercent = ({ count, total }: { count: number; total: number }) => total ? count * 100 / total : null;
export const meanStrengthLoss = ({ loss, moves }: StrengthMoves) => moves ? loss / moves : null;

export function strengthAxisValues({ axes, all }: ReturnType<typeof summarizeStrength>) {
  return [...axes.map(strengthPercent), strengthPercent({ count: all.bad, total: all.moves }), meanStrengthLoss(all)];
}

export function compareStrengthWindow(window: ReturnType<typeof summarizeStrength>) {
  return window.completed >= 10 && window.all.moves >= 100 && window.completed >= window.games * 0.8;
}

export function strengthTrend(games: StrengthGame[], selected: ReadonlySet<string> | null) {
  const chronological = [...games].reverse();
  const periods = [];
  for (let start = 0; start < chronological.length; start += 20) {
    const group = chronological.slice(start, start + 20);
    const sample = summarizeStrength(selected === null ? group : group.filter(game => selected.has(game.time.key)));
    periods.push({ ...sample, start: start + 1, end: start + group.length });
  }
  return periods;
}
