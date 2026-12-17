export type ResearchTurn = "black" | "white";
export type ResearchSaveState = "idle" | "saving" | "saved" | "error" | "temporary";

export type ResearchAnalysisCandidate = {
  rank: number; moveUsi: string; scoreType: "cp" | "mate" | null; score: number | null;
  depth: number | null; selDepth: number | null; nodes: number | null; nps: number | null; pv: string[];
};

export type ResearchAnalysisResult = {
  id: string; analysisSessionId: string; positionKey: string;
  engineId: string; engineName: string; engineVersion: string; analyzedAt: string;
  limitType: "infinite" | "time" | "depth" | "nodes"; limitValue: number | null;
  threads: number | null; hash: number | null; multiPV: number;
  depth: number | null; selDepth: number | null; nodes: number | null; nps: number | null;
  hashfull: number | null; elapsedMs: number | null; scoreType: "cp" | "mate" | null;
  score: number | null; mate: number | null; bound: string | null; pv: string[];
  candidates: ResearchAnalysisCandidate[];
};

export type SavedResearchAnalysis = {
  bookEntry?: number;
  bookContinuation?: number;
  evaluationCp: number | null;
  evaluationMate: number | null;
  bestMoveUsi: string | null;
  candidates: { moveUsi: string; scoreCp: number | null; scoreMate: number | null }[];
  principalVariation: string[];
  savedAt: string | null;
  history: ResearchAnalysisResult[];
};

export type ResearchNode = {
  id: string;
  researchId: string;
  parentId: string | null;
  moveUsi: string | null;
  moveDisplay: string | null;
  title: string;
  sfen: string;
  positionKey: string;
  ply: number;
  moveNumber: number;
  turn: ResearchTurn;
  childIds: string[];
  mainChildId: string | null;
  branchName: string;
  order: number;
  comment: string;
  tags: string[];
  isImportant: boolean;
  isMainLine: boolean;
  analysis: SavedResearchAnalysis;
  createdAt: string;
  updatedAt: string;
};

export type ResearchSourcePosition = {
  sfen: string;
  move: string;
  moveUsi?: string;
  last?: string;
};

export type ResearchProjectSummary = {
  id: string;
  folderId: string | null;
  name: string;
  description: string;
  rootNodeId: string;
  startSfen: string;
  startPly: number;
  preview?: { sfen: string; ply: number };
  boardFlipped?: boolean | null;
  sourceName: string;
  sourceInfo: { blackName?: string; whiteName?: string; originalText?: string };
  tags: string[];
  nodeCount: number;
  branchCount: number;
  analyzedNodeCount: number;
  schemaVersion: number;
  lastSelectedNodeId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ResearchFolder = {
  tags?: string[];
  id: string;
  parentId: string | null;
  name: string;
  projectCount: number;
  childFolderCount: number;
  createdAt: string;
  updatedAt: string;
};

export type ResearchProject = ResearchProjectSummary & {
  sourceKifu: ResearchSourcePosition[];
  nodes: Record<string, ResearchNode>;
};

export type ResearchBookNode = { parent: number; moveUsi: string; moveDisplay: string; comment: string; continuation?: number };

export type ResearchCreateInput = {
  boardFlipped?: boolean;
  name: string;
  folderId?: string | null;
  description?: string;
  startSfen: string;
  startPly: number;
  sourceName?: string;
  sourceKifu?: ResearchSourcePosition[];
  sourceInfo?: ResearchProject["sourceInfo"];
  tags?: string[];
  initialLine?: ResearchSourcePosition[];
  initialBook?: { nodes: ResearchBookNode[]; rootComment: string };
};
