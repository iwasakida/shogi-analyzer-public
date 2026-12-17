import { Color, Square } from 'tsshogi';
import { composedTooSimilar, solutionSimilarity } from './tsume-compose-records.mjs';
import { canonicalHisshi } from './hisshi.mjs';
import { parsePosition, applyUsiMove } from './tsume-solver.mjs';

// 必死をかける手と、放置された場合の詰み筋まで比較する。
export function hisshiSolution(proof) {
  const move=proof?.correct?.[0], answer=proof?.answers?.[move];
  if(!move||!answer)return [];
  const branch=answer.branches?.find(branch=>branch.hisshi);
  return branch?[move,branch.move,...hisshiSolution(branch.hisshi)]:[move,...(answer.threat||[])];
}

// 「型」: 玉の位置（端からの距離）、正解手（駒種・打つか動かすか・成・玉からの相対位置。出発点は問わない）、
// 玉の周り（距離2以内）の駒配置、詰めろの初手。左右反転は玉が盤の右半分に来る向きにそろえる。
function patternFor(problem,flip){
  const p=parsePosition(problem.sfen),king=p.board.findKing(Color.WHITE),answer=problem.proof?.correct?.[0];
  if(!king||!answer)return null;
  const fx=file=>flip?10-file:file,rel=at=>`${fx(at.file)-fx(king.file)},${at.rank-king.rank}`;
  const after=applyUsiMove(p,answer),to=Square.newByUSI(answer.replace('+','').slice(-2));
  const moved=after?.board.at(to);
  const zone=color=>Square.all.filter(at=>{const piece=p.board.at(at);return piece&&piece.type!=='king'&&piece.color===color&&Math.max(Math.abs(at.file-king.file),Math.abs(at.rank-king.rank))<=2;})
    .map(at=>`${p.board.at(at).type}@${rel(at)}`).sort();
  const threat=problem.proof.answers?.[answer]?.threat?.[0]||'';
  const threatTo=threat?Square.newByUSI(threat.replace('+','').slice(-2)):null;
  const BASE={promPawn:'pawn',promLance:'lance',promKnight:'knight',promSilver:'silver',horse:'bishop',dragon:'rook'};
  const threatRel=threatTo?(threat.includes('*')?`${threat[0]}*`:`${rel(Square.newByUSI(threat.slice(0,2)))}`)+`>${rel(threatTo)}`:'';
  return {
    king:`${fx(king.file)},${king.rank}`,
    tesuji:`K${fx(king.file)},${king.rank}|to${rel(to)}|threat${threatRel}`,
    result:after?`K${fx(king.file)},${king.rank}|`+Square.all.filter(at=>{const piece=after.board.at(at);return piece&&piece.color===Color.BLACK;}).map(at=>`${BASE[after.board.at(at).type]||after.board.at(at).type}@${rel(at)}`).sort().join(' '):'',
    castleSet:new Set(zone(Color.WHITE)),
    answer:`K${fx(king.file)},${king.rank}|${moved?.type}${answer.includes('*')?'*':''}${answer.endsWith('+')?'+':''}>${rel(to)}`,
    castle:zone(Color.WHITE).join(' '),
    // 正解手を指した後の攻め駒配置（長い駒の出発点の違いを無視する）
    attack:after?Square.all.filter(at=>{const piece=after.board.at(at);return piece&&piece.color===Color.BLACK;}).map(at=>`${after.board.at(at).type}@${rel(at)}`).sort().join(' '):'',
    zone:new Set([...zone(Color.WHITE),...zone(Color.BLACK).map(x=>`b:${x}`)]),
    threat:threatTo?`${threat.includes('*')?threat[0]+'*':''}>${rel(threatTo)}`:'',
  };
}
export function hisshiPattern(problem){
  const king=parsePosition(problem.sfen).board.findKing(Color.WHITE);
  return patternFor(problem,king&&king.file>5);
}
const jaccard=(a,b)=>{let both=0;for(const x of a)if(b.has(x))both++;return both/((a.size+b.size-both)||1);};
export const SIMILAR_ZONE=0.75;
export const SIMILAR_RESULT_CASTLE=0.5;
/** 次のいずれかなら同じ問題: 手筋（玉位置・行き先・詰めろの手）が同じ。正解後の攻め駒が同じで囲いも半分以上同じ。
 * 正解手の型が同じで、囲い（玉の周りの玉方の駒）が同じか、盤上の攻め駒の配置が同じ（受け駒だけ違う）か、詰め筋も同じで周辺配置がよく似ていれば同じ問題とみなす。 */
export function samePattern(a,b){
  const x=hisshiPattern(a);if(!x)return false;
  const king=parsePosition(b.sfen).board.findKing(Color.WHITE);
  for(const flip of king?.file===5?[false,true]:[king&&king.file>5]){
    const y=patternFor(b,flip);
    if(!y)continue;
    // 手筋が同じ: 玉の位置・正解の行き先・詰めろの手（出発点と行き先、成は問わない）が同じ
    if(y.tesuji===x.tesuji&&x.tesuji.includes('>'))return true;
    // 結果が同じ: 正解後の攻め駒（成駒は元の駒種）が同じで、囲いも半分以上同じ
    if(y.result===x.result&&jaccard(x.castleSet,y.castleSet)>=SIMILAR_RESULT_CASTLE)return true;
    if(x.answer!==y.answer)continue;
    if(x.castle===y.castle||x.attack===y.attack||(x.threat===y.threat&&jaccard(x.zone,y.zone)>=SIMILAR_ZONE))return true;
  }
  return false;
}

export function findHisshiSimilar(problem,problems) {
  const key=canonicalHisshi(problem.sfen),candidate={sfen:problem.sfen,solution:hisshiSolution(problem.proof)};
  return problems.find(existing=>{
    const other={sfen:existing.sfen,solution:hisshiSolution(existing.proof)};
    return canonicalHisshi(existing.sfen)===key
      ||solutionSimilarity(candidate.sfen,candidate.solution,other.sfen,other.solution)===1
      ||composedTooSimilar(candidate,other)
      ||(problem.kind!=='hisshi-introduction'&&existing.kind!=='hisshi-introduction'&&samePattern(problem,existing));
  })||null;
}
