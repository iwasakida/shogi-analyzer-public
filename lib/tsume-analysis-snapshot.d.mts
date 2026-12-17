import type { TsumeProblem } from "./tsume-types";
export type TsumeSolveSnapshot = Readonly<{
  problemId:string;
  initialSfen:string;
  currentSfen:string;
  attacker:"black"|"white";
  targetPly:number;
  playedPly:number;
  remainingTargetPly:number;
  moves:readonly string[];
  sideToMove:"black"|"white";
}>;
export function withoutTsumeAttackerKing(sfen:string,attacker:"black"|"white"):string;
export function tsumePracticeProblem<T extends TsumeProblem>(problem:T):T;
export function createTsumeSolveSnapshot(problem:TsumeProblem,currentSfen:string,moves?:string[]):TsumeSolveSnapshot;
export function rebuildTsumeSfen(problem:TsumeProblem,moves?:string[]):string;
export function sameTsumeSolveSnapshot(left:TsumeSolveSnapshot|null|undefined,right:TsumeSolveSnapshot|null|undefined):boolean;
export function resultMatchesTsumeSolveSnapshot(result:{problemId?:string|null;playedPly?:number|null;currentSfen?:string;diagnostics?:{currentSfen?:string}}|null|undefined,snapshot:TsumeSolveSnapshot|null|undefined):boolean;
