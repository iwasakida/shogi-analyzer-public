export type DisplayScore = { type: "cp" | "mate"; value: number };
export function formatMateScore(value: number): string;
export function formatEngineScore(score?: DisplayScore): string;
