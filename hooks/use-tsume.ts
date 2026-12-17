"use client";
import { loadTsumeCounts, clearTsumeCounts } from "../lib/tsume-counts-client";
import { accountFetch } from "../lib/browser-account.mjs";
import { useCallback, useEffect, useRef, useState } from "react";
import type { TsumeCounts, TsumeJobState, TsumeProblem, TsumeProgressStatus, TsumeProviderInfo, TsumePublicImportState, TsumeResult, TsumeSource } from "../lib/tsume-types";
import { requestTsume, requestTsumeStream, requestTsumeWithTimeout, TsumeRequestError, validateTsumeSolveResponse } from "../lib/tsume-response-client";
export function useTsumeApi() {
  const [extraction, setExtraction] = useState<TsumeJobState>({ status: "idle" });
  const [counts,setCounts]=useState<TsumeCounts>({total:0,history:0,public:0,verified:0,providerTrusted:0,pending:0,unknown:0,rejected:0}),[providers,setProviders]=useState<TsumeProviderInfo[]>([]),[publicImport,setPublicImport]=useState<TsumePublicImportState>({status:"idle"});
  const [countsLoaded,setCountsLoaded]=useState(false);
  const [countsError,setCountsError]=useState("");
  const [engineStatus,setEngineStatus]=useState({ready:false,starting:true,available:true});
  const [engineStatusError,setEngineStatusError]=useState("");
  const generation = useRef(0);
  // Generations are sent to a shared server. A counter alone collides when a
  // second tab (or a remounted practice screen) starts its own counter at 0.
  const sessionId = useRef<string | null>(null);
  if (!sessionId.current) sessionId.current = globalThis.crypto?.randomUUID?.() || `tsume-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const generationKey = (value:number) => `${sessionId.current}:${value}`;
  const solveAbortRef = useRef<AbortController | null>(null);
  const previousExtractionStatus = useRef("idle");
  const previousImportStatus = useRef("idle");
  const cancelCurrent = useCallback(async (reason = "position-change") => {
    const old = generationKey(generation.current);
    generation.current += 1;
    solveAbortRef.current?.abort();
    solveAbortRef.current = null;
    const request = accountFetch("/api/tsume/cancel", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ generation: old, reason }) }).catch(() => {});
    await Promise.race([request, new Promise((resolve) => setTimeout(resolve, 1_500))]);
  }, []);
  const lastRandomId = useRef("");
  const random = useCallback(async (source: TsumeSource, matePly: number, status: TsumeProgressStatus) => {
    void cancelCurrent(); const query = new URLSearchParams({ source, ...(matePly >= 13 ? { minMatePly:"13" } : { matePly:String(matePly) }), ...(status !== "all" ? { status } : {}), ...(lastRandomId.current ? { exclude: lastRandomId.current } : {}) });
    const problem = await requestTsumeWithTimeout(`/api/tsume/random?${query}`, {}, 8_000) as TsumeProblem;
    lastRandomId.current = problem?.id || "";
    return problem;
  }, [cancelCurrent]);
  const solve = useCallback(async (input: Record<string, unknown>, onUpdate?: (result:TsumeResult)=>void) => {
    const old = generationKey(generation.current);
    if (solveAbortRef.current) {
      solveAbortRef.current.abort();
      void accountFetch("/api/tsume/cancel", { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({generation:old,reason:"superseded"}) }).catch(()=>{});
    }
    const token = generationKey(++generation.current);
    const controller = new AbortController();
    solveAbortRef.current = controller;
    try {
      let result:TsumeResult | null = null;
      for (let attempt=0;attempt<2;attempt+=1) {
        try {
          const init={ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...input, generation: token }), signal:controller.signal };
          const expected={generation:token,requestId:String(input.requestId||""),problemId:String(input.problemId||""),sfen:String(input.sfen||""),playedPly:Number(input.playedPly)};
          const raw = input.stream && onUpdate
            ? await requestTsumeStream("/api/tsume/solve",init,expected,(value:TsumeResult)=>{if(token===generationKey(generation.current)&&!controller.signal.aborted)onUpdate(value);})
            : await requestTsume("/api/tsume/solve",init);
          result = validateTsumeSolveResponse(raw, { generation:token, requestId:String(input.requestId || ""), problemId:String(input.problemId || ""), sfen:String(input.sfen || ""), playedPly:Number(input.playedPly) }) as TsumeResult;
          break;
        } catch (error) {
          const detail=error as {code?:unknown;phase?:unknown};
          const temporaryNetworkFailure = error instanceof TsumeRequestError && detail.code === "HTTP_ERROR" && detail.phase === "network";
          if (!temporaryNetworkFailure || attempt > 0 || controller.signal.aborted) throw error;
        }
      }
      if (!result) throw new TsumeRequestError("解析サーバーから正しい応答を受信できませんでした。", { code:"INVALID_RESPONSE", retryable:false, phase:"response-schema" });
      return token === generationKey(generation.current) ? result : null;
    } catch (error) {
      // A late failure from an old position must never replace the current board's state.
      if (token !== generationKey(generation.current)) return null;
      throw error;
    } finally { if (solveAbortRef.current === controller) solveAbortRef.current = null; }
  }, []);
  const progress = useCallback(async (input: Record<string, unknown>) => {
    try { return await requestTsume("/api/tsume/progress", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }); }
    finally { clearTsumeCounts(); }
  }, []);
  const startExtraction = useCallback(async (input: Record<string, unknown>) => { try { setExtraction(await requestTsume("/api/tsume/extraction", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }) as TsumeJobState); } catch(error) { setExtraction({status:"error",error:error instanceof Error?error.message:"棋譜の解析を開始できませんでした。"}); } }, []);
  const cancelExtraction = useCallback(async () => setExtraction(await requestTsume("/api/tsume/extraction", { method: "DELETE" }) as TsumeJobState), []);
  const refreshCounts=useCallback(async(force=true)=>{try{const value=await loadTsumeCounts(force);setCounts(value.counts);setProviders(value.providers);setCountsLoaded(true);setCountsError("");return value;}catch(error){setCountsError(error instanceof Error?error.message:"問題数を取得できませんでした。");throw error;}},[]);
  const refreshEngineStatus=useCallback(async()=>{try{const value=await requestTsumeWithTimeout("/api/tsume/ready", {}, 8_000) as {ready:boolean;starting:boolean;available:boolean};const next={ready:Boolean(value.ready),starting:Boolean(value.starting),available:Boolean(value.available)};setEngineStatus(next);setEngineStatusError("");return next;}catch(error){setEngineStatusError(error instanceof Error?error.message:"エンジン状態を取得できませんでした。");throw error;}},[]);
  const startPublicImport=useCallback(async(input:Record<string,unknown>)=>{try{setPublicImport(await requestTsume("/api/tsume/public-import",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(input)}) as TsumePublicImportState);}catch(error){setPublicImport({status:"error",error:error instanceof Error?error.message:"公開問題の取込を開始できませんでした。"});}},[]);
  const cancelPublicImport=useCallback(async()=>setPublicImport(await requestTsume("/api/tsume/public-import",{method:"DELETE"}) as TsumePublicImportState),[]);
  useEffect(() => {
    let polling = false, disposed = false;
    void refreshCounts(false).catch(()=>{});
    void refreshEngineStatus().catch(()=>{});
    const timer = window.setInterval(async () => {
      if (polling || disposed || document.hidden) return;
      polling = true;
      try {
        const [extractionResult, importResult] = await Promise.allSettled([
          requestTsumeWithTimeout("/api/tsume/extraction", {}, 8_000) as Promise<TsumeJobState>,
          requestTsumeWithTimeout("/api/tsume/public-import", {}, 8_000) as Promise<TsumePublicImportState>,
          refreshEngineStatus()
        ]);
        if (disposed) return;
        if (extractionResult.status === "rejected" || importResult.status === "rejected") return;
        const extractionJob = extractionResult.value, job = importResult.value;
        setExtraction(current=>current.status==="error"&&extractionJob.status==="idle"?current:extractionJob);
        setPublicImport(current=>current.status==="error"&&job.status==="idle"?current:job);
        if ((extractionJob.status==="done"&&previousExtractionStatus.current!=="done") || job.status==="running" || (job.status==="done"&&previousImportStatus.current!=="done")) await refreshCounts();
        previousExtractionStatus.current=extractionJob.status;
        previousImportStatus.current=job.status;
      } catch {} finally { polling = false; }
    }, 5_000);
    return () => { disposed = true; window.clearInterval(timer); void cancelCurrent("navigation"); };
  }, [cancelCurrent,refreshCounts,refreshEngineStatus]);
  return { extraction, counts, countsLoaded, countsError, providers, publicImport, engineStatus, engineStatusError, random, solve, progress, startExtraction, cancelExtraction, startPublicImport, cancelPublicImport, refreshCounts, refreshEngineStatus, cancelCurrent };
}
