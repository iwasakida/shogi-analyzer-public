export const KOUSHU_VERSION: number;
export const KOUSHU_RULES: Readonly<Record<string, number>>;
export function winRate(cp: number): number;
export type KoushuJudgement = {
  status: "unanswered" | "correct" | "alternative" | "incorrect";
  score?: number;
  loss?: number;
  pv?: string[];
  role?: string;
  lowerBound?: boolean;
};
export function judgeKoushuAnswer(problem: { bestMove: string; bestScore: number; gap: number; pv: string[]; evaluated?: Record<string, { score: number; pv?: string[]; role?: string }> } | null, usi: string): KoushuJudgement;
export const DIFFICULTY_LABELS: Record<"easy" | "normal" | "hard", string>;
export const PHASE_LABELS: Record<"middlegame" | "endgame", string>;
export const KOUSHU_ROLE_LABELS: Record<"correct" | "trap" | "natural" | "played" | "capture" | "check" | "second", string>;
export function balanceLabel(cp: number): string;
export const KOUSHU_THEMES: Record<"pawn" | "collide", string>;
export const PAWN_TESUJI: string[];
