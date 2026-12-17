export function analysisOutputTimeout({ purpose, startedAt, durationMs, stopReason, silenceMs, now = Date.now() }) {
  const timedSearch = !purpose || purpose === "normal" || purpose === "research" || purpose === "research-extended" || String(purpose).startsWith("next-move-");
  if (!timedSearch || stopReason) return silenceMs;
  return Math.max(silenceMs, Math.max(0, startedAt + durationMs - now) + silenceMs);
}
