export const whiteKingEscape = {
  id: "koushu-941c0ddeed7c", version: 3, side: "white", ply: 66, previousMove: "5c6b",
  sfen: "ln3g2l/1ks+R5/1pp+S2npp/p2p1p3/7P1/PPP5P/1S1P1+b3/2K1P+r3/LN1G3NL w Pb2gs3p 1",
  bestMove: "8b9c", bestScore: 1400, secondScore: -767, discoveryDepth: 5, gap: 2167,
  pv: ["8b9c", "6c7b", "B*5e", "S*8b", "9c8d", "8b7c", "8d7d", "7c6d+", "5e6d"],
  shallowMoves: ["G*6a", "S*6a", "G*7i"], choices: ["G*6a", "B*5e"],
  evaluated: {
    "G*6a": { score: -1432, pv: ["G*6a", "6c7b", "6a7b", "S*7a", "8b9c", "6b7b"], role: "trap" },
    "B*5e": { score: -653, pv: ["B*5e", "6b7b", "8b9c", "S*8b", "9c8d"], role: "played" },
  },
  analysis: { checkedSingleAnswer: true, budget: { mainMs: 60000 } },
  source: { id: "white", event: "ヒューリック杯白玲戦", playedMove: "B*5e" },
};

export const blackKingEscape = {
  id: "koushu-5ded08cad0cf", version: 3, side: "black", ply: 93, previousMove: "4a5b",
  sfen: "l6nl/4k1g2/p4p1Pp/1pp6/6p1s/2PP5/PPG1+rPP1P/2K1+s3R/LN4bNL b 2G2SN4Pb 1",
  bestMove: "7h8h", bestScore: 866, secondScore: 294, discoveryDepth: 5, gap: 572,
  pv: ["7h8h", "5h6h", "G*7h", "6h7h", "7g7h"],
  shallowMoves: ["G*7i"], choices: ["G*7i", "1h5h"],
  evaluated: {
    "S*7i": { score: 294, pv: ["S*7i", "B*4e", "7h8h", "4e1h+", "1i1h"], role: "second" },
    "G*7i": { score: 271, pv: ["G*7i", "B*6h", "S*8h", "6h5i+", "8g8f"], role: "trap" },
    "1h5h": { score: -1605, pv: ["1h5h", "5g5h", "N*6h"], role: "capture" },
  },
  analysis: { checkedSingleAnswer: true, budget: { mainMs: 60000 } },
  source: { id: "black", playedMove: "7h8h" },
};

export function lessonEngine(problem) {
  const cp = (value) => ({ type: "cp", value });
  const best = { score: cp(problem.bestScore), pv: problem.pv };
  const alternatives = Object.values(problem.evaluated).map((item) => ({ ...item, score: cp(item.score) }));
  const lines = [best, ...alternatives.sort((a, b) => b.score.value - a.score.value)];
  const [trap] = problem.shallowMoves;
  return {
    name: "fake", async init() {}, async quit() {}, async clear() {},
    async go({ multiPv, searchmoves }) {
      if (searchmoves) return { lines: alternatives.filter((line) => searchmoves.includes(line.pv[0])) };
      if (multiPv === 1) return { lines: [best], bestByDepth: { 1: trap, 2: trap, 3: trap, 4: trap, 5: problem.bestMove } };
      if (multiPv === 5) return { lines: [...alternatives].sort((a, b) => Number(b.pv[0] === trap) - Number(a.pv[0] === trap)) };
      return { lines: lines.slice(0, multiPv) };
    },
  };
}
