import type { TsumeProblem, TsumeResult } from "./tsume-types";
export function getVerifiedTsumeSolution(problem: TsumeProblem | null | undefined): string[] | null;
export function hasVerifiedTsumeProof(problem: TsumeProblem | null | undefined): boolean;
export function isCompleteTsumeResult(result: TsumeResult | null | undefined): boolean;
export type TsumeSavedResponse = { move: string; sfen: string; moves: string[]; source: "stored-solution" };
export function savedTsumeResponse(problem: TsumeProblem, currentSfen: string, moves?: string[]): TsumeSavedResponse | null;

export function forcedTsumeResponse(problem: TsumeProblem, currentSfen: string, moves?: readonly string[]): { move: string; sfen: string; moves: string[] } | null;
export function composedMainLineResponse(problem: TsumeProblem, currentSfen: string, moves?: readonly string[]): { move: string; sfen: string; moves: string[]; source: "composed-main-line" } | null;
