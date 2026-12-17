import { Color, Square, handPieceTypes } from 'tsshogi';
import { parsePosition, listLegalMoves, applyUsiMove, solveTsume, normalizePositionKey } from './tsume-solver.mjs';

export const HISSHI_VERSION = 3;
const limits = { pawn:18,lance:4,knight:4,silver:4,gold:4,bishop:2,rook:2,king:2 };
const base = { promPawn:'pawn',promLance:'lance',promKnight:'knight',promSilver:'silver',horse:'bishop',dragon:'rook' };
// The unused attacker king is omitted from this single-king puzzle convention.
export function withRemainingDefenderHand(sfen) {
  const p=parsePosition(sfen), counts={};
  for(const square of Square.all){const piece=p.board.at(square);if(piece){const type=base[piece.type]||piece.type;counts[type]=(counts[type]||0)+1;}}
  for(const type of handPieceTypes){const remaining=limits[type]-(counts[type]||0)-p.hand(Color.BLACK).count(type);if(remaining<0)throw new Error('駒数が不正です');p.hand(Color.WHITE).set(type,remaining);}
  validateHisshi(p.sfen);
  return p.sfen;
}
export function validateHisshi(sfen) {
  const p = parsePosition(sfen), counts = {}, pawns = new Set();
  if (p.color !== Color.BLACK || p.board.findKing(Color.BLACK) || !p.board.findKing(Color.WHITE)) throw new Error('先手番・片玉の問題が必要です');
  for (const square of Square.all) {
    const piece=p.board.at(square); if(!piece)continue;
    const type=base[piece.type]||piece.type; counts[type]=(counts[type]||0)+1;
    const last=piece.color===Color.BLACK?1:9;
    if ((['pawn','lance'].includes(piece.type)&&square.rank===last)|| (piece.type==='knight'&&Math.abs(square.rank-last)<2)) throw new Error('行き所のない駒');
    if(piece.type==='pawn'){const key=`${piece.color}:${square.file}`;if(pawns.has(key))throw new Error('二歩');pawns.add(key);}
  }
  for(const side of [Color.BLACK,Color.WHITE])for(const type of handPieceTypes)counts[type]=(counts[type]||0)+p.hand(side).count(type);
  if(counts.king!==1 || Object.entries(counts).some(([t,n])=>n>limits[t]))throw new Error('駒数が不正です');
  if(p.board.isChecked(Color.WHITE))throw new Error('初形で王手がかかっています');
  return p;
}
export function canonicalHisshi(sfen) {
  const p=parsePosition(sfen), mirror=p.clone();
  for(const square of Square.all)mirror.board.remove(square);
  for(const square of Square.all){const piece=p.board.at(square);if(piece)mirror.board.set(new Square(10-square.file,square.rank),piece);}
  return [normalizePositionKey(p.sfen),normalizePositionKey(mirror.sfen)].sort()[0];
}
// 効率化: (1) 置換表・優先手を全探索で共有 (2) 反復深化で浅い詰みを先に確定
// (3) 受けの反証手(killer)を次の候補手の検証で最初に試す (4) 候補手ごとに予算を分け、1手が全予算を食わない。
/**
 * 詰将棋専用エンジン（KomoringHeights）で「上限の手数以内に詰まない」を先に確定させる（2026-11-27、docs/tsume-compose/mate-engine.md）。
 * 玉方の持駒をなくした局面でもエンジンが上限以内に詰めなければ、合駒を打てる元の局面でも詰まない（アプリの手数 ≥ 持駒なしの手数）。
 * 結果は解図器の「上限内に詰まない」（depth-limit）と同じ扱いにする。詰む側は今までどおり解図器で確かめるので、手順は変わらない。
 * 作業スレッドで setHisshiMateCheck(createSyncMateCheck()) を呼ぶと有効になる。
 */
let hisshiMateCheck=null;
export const hisshiMateCheckStats={calls:0,noMate:0,ms:0};
export function setHisshiMateCheck(check){hisshiMateCheck=check||null;}
const withoutWhiteHand=(sfen)=>{const parts=String(sfen).trim().split(/\s+/);parts[2]=(parts[2]||'-').replace(/\d*[a-z]/g,'')||'-';return parts.join(' ');};

export function createHisshiVerifier(options={}) {
  const maxPly=options.maxPly??7, perAnswerMs=options.timeoutMs??10000, perAnswerNodes=options.nodeLimit??500000;
  const searchMemo=new Map(), searchPreferred=new Map(), killers=[];
  const stats={nodes:0,mateCalls:0,killerHits:0};
  const hardStop=Date.now()+(options.totalMs??8000);
  let deadline=Math.min(hardStop,Date.now()+perAnswerMs), remaining=perAnswerNodes;
  const resetBudget=(ms=perAnswerMs)=>{deadline=Math.min(hardStop,Date.now()+ms);remaining=perAnswerNodes;};
  const mate=(p,limit=maxPly)=>{
    stats.mateCalls++;
    let last={status:'unknown',reason:'budget',pv:[]};
    for(let ply=1;ply<=limit;ply+=2){
      if(Date.now()>=deadline||remaining<=0)return {status:'unknown',reason:'budget',pv:[]};
      // 1手詰めは解図器のほうが速い。3手以上を読む前にエンジンで「上限以内に詰まない」を確かめる
      if(ply===3&&hisshiMateCheck&&p.color===Color.BLACK){
        const started=Date.now(),bare=hisshiMateCheck(withoutWhiteHand(p.sfen),{timeoutMs:300,maxLen:limit});
        hisshiMateCheckStats.calls++;hisshiMateCheckStats.ms+=Date.now()-started;
        if(bare?.status==='nomate'){
          hisshiMateCheckStats.noMate++;
          // 解図器と同じく、まったく詰まない（手数の上限なしで不詰）なら nomate、上限以内に詰まないだけなら depth-limit
          const absolute=hisshiMateCheck(withoutWhiteHand(p.sfen),{timeoutMs:200,maxLen:0});
          hisshiMateCheckStats.ms+=Date.now()-started;
          return absolute?.status==='nomate'?{status:'nomate',pv:[],engine:'mate-engine'}:{status:'unknown',reason:'depth-limit',pv:[],engine:'mate-engine'};
        }
      }
      const r=solveTsume(p,{attacker:Color.BLACK,allowMissingAttackerKing:true,maxPly:ply,timeoutMs:Math.max(1,deadline-Date.now()),nodeLimit:remaining,stopAtFirstMate:true,searchMemo,searchPreferred});
      remaining-=r.nodes;stats.nodes+=r.nodes;
      if(r.status==='mate')return r;
      if(r.status==='unknown')return r;
      // nomate: 確定不詰(depthLimitedでない)なら終了、そうでなければ深くする
      if(!r.depthLimited)return r;
      last=r;
    }
    return last.status==='nomate'?{...last,status:'unknown',reason:'depth-limit'}:last;
  };
  // 詰めろ=パスして maxPly 手以内に詰む。上限内に詰まないものは詰めろでない(上限付きの必至)として扱う。
  const threat=(p)=>{const r=mate(parsePosition(p.sfen.replace(' w ',' b ')));return r.status==='unknown'&&r.reason==='depth-limit'?{...r,status:'nomate'}:r;};
  const position=(p)=>{
    const t=threat(p);
    if(t.status!=='mate')return {status:t.status==='nomate'?'incorrect':'pending',reason:'threat',threat:[]};
    const defenses=listLegalMoves(p);
    if(!defenses.length)return {status:'pending',reason:'no-defenses'};
    const rank=(m)=>{const i=killers.indexOf(m.usi);return i<0?killers.length:i;};
    defenses.sort((a,b)=>rank(a)-rank(b));
    const branches=[];let pending=false;
    for(const defense of defenses){
      const result=mate(applyUsiMove(p,defense.usi));
      if(result.status==='nomate'){
        const i=killers.indexOf(defense.usi);
        if(i>=0){killers.splice(i,1);stats.killerHits++;}
        killers.unshift(defense.usi);killers.length=Math.min(killers.length,16);
        return {status:'incorrect',reason:'defense',refutation:defense.usi,threat:t.pv};
      }
      if(result.status!=='mate')pending=true;
      else branches.push({move:defense.usi,pv:result.pv});
    }
    return pending?{status:'pending',reason:'unresolved-defense',threat:t.pv}:{status:'correct',threat:t.pv,branches};
  };
  const answer=(root,usi)=>{
    resetBudget();
    const p=applyUsiMove(root,usi);
    if(!p)return {status:'pending',reason:'illegal'};
    if(p.checked)return {status:'off-topic',reason:'check'};
    return position(p);
  };
  // 受けが1つも無くても成立しない、の前段: 詰めろ(パスして詰む)だけを安く判定する。
  const screen=(root,usi)=>{
    resetBudget(options.screenMs??200);
    const p=applyUsiMove(root,usi);
    if(!p||p.checked)return {status:'off-topic'};
    const t=threat(p);
    return {status:t.status==='mate'?'maybe':t.status==='nomate'?'incorrect':'pending',reason:'threat'};
  };
  return {mate,position,answer,screen,stats,reset:resetBudget};
}
function verifyHisshiAt(sfen,options={}) {
  const root=validateHisshi(sfen), verifier=createHisshiVerifier(options);
  // 初形に3手以内の詰みがあれば必至問題として不適(長い詰みは、正解手が非王手で唯一かどうかの分類で扱う)。
  const immediate=verifier.mate(root,options.initialMatePly??1);
  if(immediate.status==='mate')return {status:'rejected',reason:'initial-mate'};
  if(immediate.status==='unknown'&&immediate.reason!=='depth-limit')return {status:'pending',reason:'initial-mate'};
  const initial=verifier.position(parsePosition(root.sfen.replace(' b ',' w ')));
  // 初形が既に必至なら受け番の手で手待ちが多数正解になり、唯一解の判定で落ちる。未確定は続行する。
  if(initial.status==='correct')return {status:'rejected',reason:'already-hisshi'};
  const answers={}, moves=listLegalMoves(root);
  // 段階1: 詰めろを作らない手を安く落とす。段階2: 残った手だけ全受けを検証する。
  const survivors=[];
  for(const move of moves){
    const screened=verifier.screen(root,move.usi);
    if(screened.status==='maybe'||screened.status==='pending')survivors.push(move.usi);
    else answers[move.usi]={status:screened.status==='off-topic'?'off-topic':'incorrect',reason:screened.status==='off-topic'?'check':'threat'};
  }
  let correctCount=0;
  for(const usi of survivors){
    answers[usi]=verifier.answer(root,usi);
    if(answers[usi].status==='correct'&&++correctCount>1&&options.stopOnSecondCorrect!==false)break;
  }
  for(const move of moves)if(!answers[move.usi])answers[move.usi]={status:'pending',reason:'skipped-after-second-correct'};
  const correct=Object.keys(answers).filter(m=>answers[m].status==='correct');
  const pending=correct.length<2&&Object.values(answers).some(r=>r.status==='pending');
  return {status:pending?'pending':correct.length===1?'accepted':'rejected',reason:pending?'unresolved-answer':correct.length===1?'unique':'answer-count',correct,answers,stats:verifier.stats};
}
// 深さ上限で未確定の候補だけ、探索手数を段階的に増やして再検証する(浅い段階で確定するものは安く済む)。
export function verifyHisshi(sfen,options={}) {
  const ladder=options.maxPlyLadder??[options.maxPly??7,11];
  let result;
  for(const maxPly of ladder){result=verifyHisshiAt(sfen,{...options,maxPly});if(result.status!=='pending'||result.reason!=='unresolved-answer')break;}
  return result;
}
export function minimizeHisshi(sfen,options={}) {
  const normalize=value=>options.defenderHandRule==='remaining-all'?withRemainingDefenderHand(value):value;
  sfen=normalize(sfen);
  let current=verifyHisshi(sfen,options), root=parsePosition(sfen); const removed=[];
  if(current.status!=='accepted')return {sfen:root.sfen,proof:current,removed};
  let changed=true;
  while(changed){changed=false;
    const candidates=[];
    for(const square of Square.all){const piece=root.board.at(square);if(piece&&piece.type!=='king'){const p=root.clone();p.board.remove(square);candidates.push([p,`board:${square.usi}`]);}}
    for(const type of handPieceTypes)if(root.hand(Color.BLACK).count(type)){const p=root.clone();p.hand(Color.BLACK).reduce(type,1);candidates.push([p,`hand:${type}`]);}
    for(const [p,label] of candidates){let proof;try{proof=verifyHisshi(normalize(p.sfen),options);}catch{continue;}
      if(proof.status==='accepted'&&proof.correct[0]===current.correct[0]){root=parsePosition(normalize(p.sfen));current=proof;removed.push(label);changed=true;break;}}
  }
  return {sfen:root.sfen,proof:current,removed};
}

// 王手の導入手の全応手が、即詰みまたは1手必死へつながる問題。
export function verifyHisshiIntroduction(sfen,options={}) {
  const root=validateHisshi(sfen),answers={},memo=new Map();
  // 全体の制限時間（作成時に1局面へ時間をかけすぎない）。超えたら未確定にする
  const deadline=options.introductionMs?Date.now()+options.introductionMs:Infinity;
  for(const move of listLegalMoves(root)){
    if(Date.now()>=deadline)return {status:'pending',reason:'budget',correct:[],answers};
    const checked=applyUsiMove(root,move.usi);
    if(!checked.checked){answers[move.usi]={status:'off-topic',reason:'quiet-introduction'};continue;}
    const defenses=listLegalMoves(checked),branches=[];
    if(!defenses.length)return {status:'rejected',reason:'initial-mate',correct:[],answers};
    let pending=false,refutation=null;
    for(const defense of defenses){
      if(Date.now()>=deadline){pending=true;break;}
      const child=applyUsiMove(checked,defense.usi), key=normalizePositionKey(child.sfen);
      let continuation=memo.get(key);
      if(!continuation){
        const mate=solveTsume(child,{attacker:Color.BLACK,allowMissingAttackerKing:true,maxPly:options.maxPly??11,
          timeoutMs:options.timeoutMs??10000,nodeLimit:options.nodeLimit??500000,stopAtFirstMate:true});
        if(mate.status==='mate')continuation={status:'correct',line:mate.pv};
        else {
          const proof=verifyHisshi(child.sfen,options),first=proof.correct?.[0];
          continuation=first?{status:'correct',line:[first],proof}:proof.status==='pending'?{status:'pending'}:{status:'incorrect'};
        }
        memo.set(key,continuation);
      }
      if(continuation.status==='incorrect'){refutation=defense.usi;break;}
      if(continuation.status==='pending')pending=true;
      else branches.push({move:defense.usi,pv:continuation.line,...(continuation.proof?{hisshi:continuation.proof}: {})});
    }
    answers[move.usi]=refutation?{status:'incorrect',reason:'defense',refutation}
      :pending?{status:'pending',reason:'unresolved-introduction'}:branches.some(branch=>branch.hisshi)?{status:'correct',branches}:{status:'off-topic',reason:'mate'};
  }
  const correct=Object.keys(answers).filter(move=>answers[move].status==='correct');
  const pending=Object.values(answers).some(answer=>answer.status==='pending');
  return {status:pending?'pending':correct.length===1?'accepted':'rejected',reason:pending?'unresolved-answer':correct.length===1?'unique':'answer-count',correct,answers};
}
