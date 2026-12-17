import type { TsumeSolveSnapshot } from "./tsume-analysis-snapshot.mjs";
import { isCompleteTsumeResult } from "./tsume-playback.mjs";
import type { TsumeResult } from "./tsume-types";

export function tsumeAnalysisKey(snapshot:TsumeSolveSnapshot, kind:string) {
  return JSON.stringify([snapshot.problemId,snapshot.initialSfen,snapshot.attacker,snapshot.targetPly,
    snapshot.currentSfen.split(/\s+/).slice(0,3).join(" "),snapshot.playedPly,kind]);
}

// 採点用に残す過去の誤答記録を、現在局面の判定に使わない。
export function tsumeHintNotice(snapshot:TsumeSolveSnapshot, result:TsumeResult) {
  if(result.status==="mate"&&typeof result.distance==="number"&&snapshot.playedPly+result.distance>snapshot.targetPly){
    if(snapshot.playedPly===0)return isCompleteTsumeResult(result)
      ? `初期局面の解析結果は${result.distance}手詰です。問題に表示された${snapshot.targetPly}手と一致しません。`
      : `初期局面の候補手順は${result.distance}手です。表示された${snapshot.targetPly}手で詰められるかは未確認です。`;
    return isCompleteTsumeResult(result)
      ? `この手順では${snapshot.targetPly}手を超えます。最短手順から外れています。一手戻すか、最初からやり直してください。`
      : `解析された候補手順は${snapshot.targetPly}手を超えます。指定手数で詰められるかは未確認です。`;
  }
  if(result.status==="nomate"&&result.complete===true){
    if(snapshot.playedPly===0)return `初期局面で${snapshot.targetPly}手以内の詰みを確認できませんでした。解答から再解析するか、別の問題を選んでください。`;
    return `現在の局面では${snapshot.remainingTargetPly}手以内に詰みません。以前の手を見直してください。`;
  }
  return "";
}

export function tsumeHintFromLine(source:TsumeSolveSnapshot, result:TsumeResult|null, current:TsumeSolveSnapshot):TsumeResult|null {
  const offset=current.playedPly-source.playedPly;
  if(!result||result.status!=="mate"||offset<0||!result.pv[offset]
    ||source.problemId!==current.problemId||source.initialSfen!==current.initialSfen
    ||source.attacker!==current.attacker||source.targetPly!==current.targetPly
    ||source.moves.some((move,index)=>current.moves[index]!==move)
    ||result.pv.slice(0,offset).some((move,index)=>current.moves[source.playedPly+index]!==move))return null;
  return {...result,pv:result.pv.slice(offset),distance:typeof result.distance==="number"?result.distance-offset:undefined,
    problemId:current.problemId,currentSfen:current.currentSfen,playedPly:current.playedPly,
    // A displayed continuation does not independently certify this subtree's shortest mate.
    complete:false,exact:false,distanceExact:false};
}

export function hasReusableTsumeAnswer(result:TsumeResult|null|undefined) {
  return result?.status==="mate"&&result.pv.length>0;
}
