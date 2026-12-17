export type BlunderCandidate = { multipv: number; score?: { type: "cp" | "mate"; value: number }; pv?: string[] };
export const BLUNDER_LEVELS: { id: number; label: string; rate: number; width: number }[];
export const BLUNDER_MULTI_PV: number;
export function normalizeBlunderLevel(value: unknown): 0 | 1 | 2 | 3;
export function blunderCooldownActive(blunderPlies: number[] | undefined, ply: number): boolean;
export function chooseBlunder(args: { candidates: BlunderCandidate[]; level: number; ply: number; gameId: string; blunderPlies?: number[] }): string | null;
