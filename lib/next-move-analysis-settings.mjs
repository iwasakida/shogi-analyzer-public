// Interactive practice has its own budget; generation and free review keep their settings.
export const NEXT_MOVE_PLAY_ANALYSIS_MS = 5_000;

export const NEXT_MOVE_ANALYSIS_SECONDS = [1, 2, 3, 5, 10, 20, 30];
export const NEXT_MOVE_ANALYSIS_CANDIDATES = [1, 2, 3, 5];
export const DEFAULT_NEXT_MOVE_ANALYSIS_SETTINGS = { seconds: 3, multiPv: 1 };

export function parseNextMoveAnalysisSettings(value) {
  const seconds = Number(value?.seconds), multiPv = Number(value?.multiPv);
  if (!NEXT_MOVE_ANALYSIS_SECONDS.includes(seconds) || !NEXT_MOVE_ANALYSIS_CANDIDATES.includes(multiPv)) return null;
  return { seconds, multiPv, durationMs: seconds * 1000 };
}

export function sameNextMoveAnalysisSettings(first, second) {
  return Number(first?.durationMs) === Number(second?.durationMs) && Number(first?.multiPv) === Number(second?.multiPv);
}

export function nextMoveAnalysisSettingsForContext(purpose, durationMs, multiPv) {
  if (!["next-move-generation", "next-move-question", "next-move-answer"].includes(purpose)) return null;
  const fallbackMultiPv = purpose === "next-move-answer" ? 1 : 3;
  const requestedDurationMs = Number(durationMs);
  const safeDurationMs = Math.min(600_000, Math.max(1_000, Math.floor(Number.isFinite(requestedDurationMs) && requestedDurationMs > 0 ? requestedDurationMs : 3_000)));
  const requestedMultiPv = Number(multiPv) || fallbackMultiPv;
  if (!NEXT_MOVE_ANALYSIS_CANDIDATES.includes(requestedMultiPv)) return null;
  return { seconds: safeDurationMs / 1000, multiPv: requestedMultiPv, durationMs: safeDurationMs };
}

// 回答の持ち時間は、出題解析の締切とは別に確保します。
export function nextMoveAnswerTiming(durationMs, now = Date.now()) {
  const settings = nextMoveAnalysisSettingsForContext("next-move-answer", durationMs, 1);
  return { durationMs: settings.durationMs, deadline: now + settings.durationMs + 60_000 };
}
