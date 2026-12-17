import { accountFetch } from "./browser-account.mjs";
export class TsumeRequestError extends Error {
  constructor(message, detail = {}) {
    super(message);
    this.name = "TsumeRequestError";
    this.code = detail.code || "HTTP_ERROR";
    this.retryable = detail.retryable !== false;
    this.phase = detail.phase || "request";
    this.problemId = detail.problemId || null;
    this.requestId = detail.requestId || null;
    this.status = detail.status;
  }
}

export async function parseTsumeResponse(response) {
  const contentType = (response.headers.get("content-type") || "").toLowerCase();
  let text = "";
  try { text = await response.text(); } catch { throw new TsumeRequestError("サーバーからの応答を読み取れませんでした。", { code:"INVALID_RESPONSE", retryable:true, phase:"response-body", status:response.status }); }
  if (!contentType.includes("application/json")) {
    if (response.status === 404 || /<!doctype|<html/i.test(text)) throw new TsumeRequestError("詰将棋APIが利用できません。Mac側のサーバーを再起動してください。", { code:"INVALID_RESPONSE", retryable:true, phase:"content-type", status:response.status });
    throw new TsumeRequestError("サーバーから不正な応答を受信しました。", { code:"INVALID_RESPONSE", retryable:true, phase:"content-type", status:response.status });
  }
  if (!text.trim()) throw new TsumeRequestError("サーバーから空の応答を受信しました。", { code:"INVALID_RESPONSE", retryable:true, phase:"response-body", status:response.status });
  let value;
  try { value = JSON.parse(text); } catch { throw new TsumeRequestError("サーバーから不正な応答を受信しました。", { code:"INVALID_RESPONSE", retryable:true, phase:"response-json", status:response.status }); }
  if (!response.ok) {
    if (response.status === 404 && value?.code === "NO_PUBLIC_PROBLEMS") throw new Error("公開問題はまだ取り込まれていません。マイページの詰将棋にある「公開問題を追加」から取り込んでください。");
    throw new TsumeRequestError(typeof value?.userMessage === "string" ? value.userMessage : typeof value?.error === "string" ? value.error : `詰将棋APIでエラーが発生しました。（HTTP ${response.status}）`, { ...value, status:response.status });
  }
  return value;
}

const positionKey = (sfen) => String(sfen || "").trim().split(/\s+/).slice(0, 3).join(" ");

export function validateTsumeSolveResponse(value, expected = {}) {
  const invalid = (message = "解析サーバーの応答形式が一致しませんでした。") => {
    throw new TsumeRequestError(message, { code:"INVALID_RESPONSE", retryable:false, phase:"response-schema",
      problemId:expected.problemId || null, requestId:expected.requestId || null });
  };
  if (!value || typeof value !== "object" || !["mate", "nomate", "unknown", "forced", "practice"].includes(value.status)) invalid();
  if (!Array.isArray(value.pv) || value.pv.some((move) => typeof move !== "string")) invalid();
  if (value.status === "forced" && (value.pv.length !== 1 || value.complete !== true || value.selection !== "forced-reply")) invalid();
  if (value.status === "practice" && (value.pv.length !== 1 || value.complete !== false || value.selection !== "time-budget-play")) invalid();
  if (!Number.isFinite(Number(value.nodes ?? 0))) invalid();
  if (typeof value.generation !== "string" || typeof value.requestId !== "string") invalid();
  if (!Number.isInteger(Number(value.playedPly))) invalid();
  if (value.status === "unknown" && (!value.failure || typeof value.failure.code !== "string" || typeof value.failure.userMessage !== "string" || typeof value.failure.retryable !== "boolean")) invalid();
  const stale = value.generation !== String(expected.generation || value.generation)
    || value.requestId !== String(expected.requestId || value.requestId)
    || (expected.problemId && value.problemId !== expected.problemId)
    || (expected.sfen && positionKey(value.currentSfen || value.diagnostics?.currentSfen) !== positionKey(expected.sfen))
    || (Number.isInteger(Number(expected.playedPly)) && Number(value.playedPly) !== Number(expected.playedPly));
  if (stale) throw new TsumeRequestError("古い局面の解析結果を破棄しました。", { code:"STALE_RESULT", retryable:false, phase:"response-match",
    problemId:expected.problemId || null, requestId:expected.requestId || null });
  return value;
}

export async function requestTsume(input, init) {
  try { return await parseTsumeResponse(await accountFetch(input, init)); }
  catch (error) {
    if (error?.name === "AbortError") throw new TsumeRequestError("解析を中断しました。局面を保持したまま再解析できます。", { code:"ABORTED", retryable:true, phase:"request" });
    if (error instanceof TypeError) throw new TsumeRequestError("サーバーへ接続できません。Mac側の起動状態とネットワークを確認してください。", { code:"HTTP_ERROR", retryable:true, phase:"network" });
    const message = error instanceof Error ? error.message : "サーバーから不正な応答を受信しました。";
    if (/The string did not match|Unexpected token|JSON Parse error/i.test(message)) throw new TsumeRequestError("サーバーから不正な応答を受信しました。", { code:"INVALID_RESPONSE", retryable:true, phase:"response-json" });
    throw error;
  }
}

export async function requestTsumeWithTimeout(input, init = {}, timeoutMs = 8_000) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, Math.max(1, Number(timeoutMs) || 8_000));
  const onAbort = () => controller.abort();
  if (init.signal) {
    if (init.signal.aborted) controller.abort();
    else init.signal.addEventListener("abort", onAbort, { once: true });
  }
  try {
    return await requestTsume(input, { ...init, signal: controller.signal });
  } catch (error) {
    if (timedOut) throw new TsumeRequestError("問題の読み込みがタイムアウトしました。もう一度お試しください。", { code: "TIMEOUT", retryable: true, phase: "request" });
    throw error;
  } finally {
    clearTimeout(timer);
    init.signal?.removeEventListener("abort", onAbort);
  }
}

export async function requestTsumeStream(input, init, expected, onUpdate) {
  const response = await accountFetch(input, init);
  if (!response.ok || !(response.headers.get("content-type") || "").includes("application/x-ndjson")) {
    return validateTsumeSolveResponse(await parseTsumeResponse(response), expected);
  }
  if (!response.body) throw new TsumeRequestError("解析結果を受信できませんでした。", {code:"INVALID_RESPONSE"});
  const reader=response.body.getReader(),decoder=new TextDecoder();
  let pending="",result=null;
  const accept=(line)=>{
    if(!line.trim())return;
    const event=JSON.parse(line);
    if(!["update","result"].includes(event.type))throw new TsumeRequestError("解析結果の形式が不正です。", {code:"INVALID_RESPONSE"});
    const value=validateTsumeSolveResponse(event.result,expected);
    if(event.type==="update")onUpdate(value);else result=value;
  };
  try {
    while(true){
      const {value,done}=await reader.read();
      pending+=decoder.decode(value,{stream:!done});
      let newline;
      while((newline=pending.indexOf("\n"))>=0){accept(pending.slice(0,newline));pending=pending.slice(newline+1);}
      if(done){accept(pending);break;}
    }
    if(!result)throw new TsumeRequestError("解析結果の受信が途中で切れました。再解析してください。", {code:"HTTP_ERROR",phase:"network"});
    return result;
  } finally { await reader.cancel().catch(()=>{});reader.releaseLock(); }
}
