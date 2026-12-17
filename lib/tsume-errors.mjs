export const TSUME_ERROR_CODES = Object.freeze({
  INVALID_SFEN: "INVALID_SFEN",
  ILLEGAL_MOVE: "ILLEGAL_MOVE",
  TURN_MISMATCH: "TURN_MISMATCH",
  INVALID_HAND: "INVALID_HAND",
  CHECK_STATE_ERROR: "CHECK_STATE_ERROR",
  NO_LEGAL_REPLY: "NO_LEGAL_REPLY",
  TIMEOUT: "TIMEOUT",
  NODE_LIMIT: "NODE_LIMIT",
  ENGINE_DISCONNECTED: "ENGINE_DISCONNECTED",
  ENGINE_CAPACITY: "ENGINE_CAPACITY",
  ENGINE_PROTOCOL_ERROR: "ENGINE_PROTOCOL_ERROR",
  HTTP_ERROR: "HTTP_ERROR",
  INVALID_RESPONSE: "INVALID_RESPONSE",
  STALE_RESULT: "STALE_RESULT",
  ABORTED: "ABORTED",
  CACHE_ERROR: "CACHE_ERROR",
  UNKNOWN_SEARCH_RESULT: "UNKNOWN_SEARCH_RESULT",
  INTERNAL_ERROR: "INTERNAL_ERROR",
});

const details = {
  ENGINE_CAPACITY: { status:503, retryable:true, userMessage:"解析できる人数の上限に達しています。解析が終了してから再試行してください。" },
  INVALID_SFEN: { status:400, retryable:false, userMessage:"局面の再構築に失敗しました。問題を最初から読み直してください。" },
  ILLEGAL_MOVE: { status:400, retryable:false, userMessage:"着手を局面へ適用できませんでした。問題を最初から読み直してください。" },
  TURN_MISMATCH: { status:409, retryable:false, userMessage:"手番が一致しません。問題を最初から読み直してください。" },
  INVALID_HAND: { status:400, retryable:false, userMessage:"持ち駒の情報を復元できませんでした。問題を最初から読み直してください。" },
  CHECK_STATE_ERROR: { status:409, retryable:false, userMessage:"王手局面を確認できませんでした。問題を最初から読み直してください。" },
  NO_LEGAL_REPLY: { status:409, retryable:false, userMessage:"玉方の合法な応手を生成できませんでした。" },
  TIMEOUT: { status:503, retryable:true, userMessage:"応手の解析が時間内に終わりませんでした。現在の局面から再解析できます。" },
  NODE_LIMIT: { status:503, retryable:true, userMessage:"探索量の上限に達しました。再解析するか、自由検討で確認してください。" },
  ENGINE_DISCONNECTED: { status:503, retryable:true, userMessage:"解析エンジンに接続できていません。再接続後に解析できます。" },
  ENGINE_PROTOCOL_ERROR: { status:502, retryable:true, userMessage:"解析エンジンから正しい応答を受信できませんでした。" },
  HTTP_ERROR: { status:502, retryable:true, userMessage:"解析サーバーとの通信に失敗しました。局面を保持したまま再試行できます。" },
  INVALID_RESPONSE: { status:502, retryable:true, userMessage:"解析サーバーから正しい応答を受信できませんでした。" },
  STALE_RESULT: { status:409, retryable:false, userMessage:"古い局面の解析結果を破棄しました。" },
  ABORTED: { status:499, retryable:true, userMessage:"解析を中断しました。局面を保持したまま再解析できます。" },
  CACHE_ERROR: { status:500, retryable:true, userMessage:"解析結果の保存に失敗しました。局面を保持したまま再解析できます。" },
  UNKNOWN_SEARCH_RESULT: { status:503, retryable:true, userMessage:"玉方の応手を確定できませんでした。再解析するか、自由検討で確認してください。" },
  INTERNAL_ERROR: { status:500, retryable:true, userMessage:"詰将棋の処理中に内部エラーが発生しました。局面を保持したまま再試行できます。" },
};

export class TsumeError extends Error {
  constructor(code, message, context = {}) {
    const definition = details[code] || details.INTERNAL_ERROR;
    super(message || definition.userMessage, context.cause ? { cause:context.cause } : undefined);
    this.name = "TsumeError";
    this.code = details[code] ? code : TSUME_ERROR_CODES.INTERNAL_ERROR;
    this.status = context.status || definition.status;
    this.userMessage = context.userMessage || definition.userMessage;
    this.retryable = context.retryable ?? definition.retryable;
    this.phase = context.phase || "unknown";
    this.problemId = context.problemId || null;
    this.requestId = context.requestId || null;
    if (context.workerStack) this.workerStack = context.workerStack;
  }
}

export function classifyTsumeError(error, context = {}) {
  if (error instanceof TsumeError) {
    if (context.phase && error.phase === "unknown") error.phase = context.phase;
    if (context.problemId && !error.problemId) error.problemId = context.problemId;
    if (context.requestId && !error.requestId) error.requestId = context.requestId;
    return error;
  }
  const message = error instanceof Error ? error.message : String(error || "");
  const rawCode = typeof error?.code === "string" ? error.code.toUpperCase().replaceAll("-", "_") : "";
  let code = details[rawCode] ? rawCode : TSUME_ERROR_CODES.INTERNAL_ERROR;
  if (/SFEN|position.*parse|局面.*解析/i.test(message)) code = TSUME_ERROR_CODES.INVALID_SFEN;
  else if (/illegal move|invalid move|非合法|着手.*適用/i.test(message)) code = TSUME_ERROR_CODES.ILLEGAL_MOVE;
  else if (/turn mismatch|手番.*一致/i.test(message)) code = TSUME_ERROR_CODES.TURN_MISMATCH;
  else if (/SQLITE|database|cache/i.test(message)) code = TSUME_ERROR_CODES.CACHE_ERROR;
  else if (/AbortError|aborted|cancelled|canceled/i.test(`${error?.name || ""} ${message}`)) code = TSUME_ERROR_CODES.ABORTED;
  else if (/timeout|time.?out/i.test(message)) code = TSUME_ERROR_CODES.TIMEOUT;
  else if (/node.?limit/i.test(message)) code = TSUME_ERROR_CODES.NODE_LIMIT;
  else if (/worker.*exit|protocol|message port/i.test(message)) code = TSUME_ERROR_CODES.ENGINE_PROTOCOL_ERROR;
  return new TsumeError(code, message || undefined, { ...context, cause:error });
}

export function publicTsumeError(error, context = {}) {
  const classified = classifyTsumeError(error, context);
  return {
    code: classified.code,
    userMessage: classified.userMessage,
    error: classified.userMessage,
    retryable: classified.retryable,
    problemId: classified.problemId,
    phase: classified.phase,
    requestId: classified.requestId,
  };
}
