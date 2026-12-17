import { Color, Position, handPieceTypes } from "tsshogi";
import { listLegalMoves } from "./tsume-solver.mjs";

// Only complete mating lines can compete on the number of unused attacking pieces.
export function preferMateCandidate(sfen, analysis) {
  const candidates = [...(analysis.candidates || [])].sort((a,b)=>a.multipv-b.multipv);
  const best = candidates[0];
  if (best?.score?.type !== "mate" || !best.score.value) return analysis;
  const root = Position.newBySFEN(sfen);
  if (!root) return analysis;
  const attacker = best.score.value > 0 ? root.color : root.color === Color.BLACK ? Color.WHITE : Color.BLACK;
  const remaining = candidate => {
    const position = Position.newBySFEN(sfen);
    for (const usi of candidate.pv || []) {
      const move = position.createMoveByUSI(usi);
      if (!move || !position.isValidMove(move) || !position.doMove(move)) return null;
    }
    if (position.color === attacker || !position.checked || listLegalMoves(position).length) return null;
    return handPieceTypes.reduce((total,type)=>total+position.hand(attacker).count(type),0);
  };
  const tied = candidates.filter(candidate=>candidate.score?.type === "mate" && candidate.score.value === best.score.value);
  const counts = new Map(tied.map(candidate=>[candidate,remaining(candidate)]));
  const known = tied.filter(candidate=>counts.get(candidate) !== null);
  // An incomplete principal line is not evidence for a different preference.
  if (counts.get(best) === null || known.length < 2) return analysis;
  known.sort((a,b)=>counts.get(a)-counts.get(b) || a.multipv-b.multipv);
  if (known[0] === best) return analysis;
  let index = 0;
  const ranked = candidates.map(candidate=>tied.includes(candidate) && counts.get(candidate) !== null ? known[index++] : candidate).map((candidate,i)=>({...candidate,multipv:i+1}));
  return {...analysis,candidates:ranked,bestmove:ranked[0].pv[0],pv:ranked[0].pv,score:ranked[0].score};
}
