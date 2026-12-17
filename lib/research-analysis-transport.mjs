export function analysisContextMatches(message, current) {
  return current.analysisSessionId
    ? message.analysisSessionId === current.analysisSessionId && message.requestId === current.requestId && message.positionKey === current.positionKey && message.nodeId === current.nodeId && message.researchId === current.researchId
    : !message.analysisSessionId && !message.requestId && !message.positionKey && !message.nodeId && !message.researchId;
}

export function currentAnalysisError(message, current) {
  const hasContext = Boolean(message.analysisSessionId || message.requestId || message.positionKey || message.researchId || message.nodeId);
  return !hasContext || analysisContextMatches(message, current);
}

export function pendingAnalysisForConnection(pending, current, sfen, enabled) {
  return pending && (enabled || pending.context?.purpose === "kifu-graph") && analysisContextMatches(pending.context, current) && pending.sfen === sfen ? pending : null;
}

export function hasAnalysisOutput(message) {
  return Boolean(message.terminal || message.bestmove || message.pv?.length || message.candidates?.some(candidate => candidate.pv?.length));
}
