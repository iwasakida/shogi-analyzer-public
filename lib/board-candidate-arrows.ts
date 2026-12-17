export const boardCandidateStyles = [
  { label: "最善手", color: "#cc5a19" },
  { label: "次善手", color: "#b87827" },
  { label: "第3候補", color: "#9c8b4d" },
];

type Point = readonly number[];
export function candidateArrowLayout(moves: (string | undefined)[], flipped: boolean, dropOrigin: Point | null = null, dropOrigins: (Point | null)[] = []) {
  const point = (file: number, rank: number) => flipped ? [file * 10 - 5, 95 - rank * 10] : [95 - file * 10, rank * 10 - 5];
  const arrows = moves.slice(0, 3).flatMap((move, index) => {
    const match = move?.match(/^([1-9][a-i]|[PLNSGBR]\*)([1-9])([a-i])\+?$/);
    if (!match) return [];
    const drop = match[1].endsWith("*");
    const end = point(Number(match[2]), match[3].charCodeAt(0) - 96);
    const start = drop ? dropOrigins[index] ?? (index === 0 ? dropOrigin : null) : point(Number(match[1][0]), match[1].charCodeAt(1) - 96);
    return [{ index, start, end, dropPiece: drop ? match[1][0] : null, length: start ? Math.hypot(end[0] - start[0], end[1] - start[1]) : 0 }];
  });
  // Shorter arrows sit above longer ones; tied lengths put the best candidate on top.
  return arrows.sort((a, b) => b.length - a.length || b.index - a.index);
}
