export type ResearchAnalysisContext = { researchId?: string; nodeId?: string; analysisSessionId?: string; requestId?: string; positionKey?: string };
export type PendingResearchAnalysis = { type: "analyze"; sfen: string; context: ResearchAnalysisContext; minimumDepth?: number; durationMs?: number; multiPv?: number };
export function analysisContextMatches(message: ResearchAnalysisContext, current: ResearchAnalysisContext): boolean;
export function currentAnalysisError(message: ResearchAnalysisContext, current: ResearchAnalysisContext): boolean;
export function pendingAnalysisForConnection(pending: PendingResearchAnalysis | null, current: ResearchAnalysisContext, sfen: string, enabled: boolean): PendingResearchAnalysis | null;

export function hasAnalysisOutput(message: {terminal?:string;bestmove?:string;pv?:string[];candidates?:{pv?:string[]}[]}): boolean;
