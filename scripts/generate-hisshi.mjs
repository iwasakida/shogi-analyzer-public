import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {Color,Piece,PieceType,Square,handPieceTypes} from 'tsshogi';
import {findHisshiSimilar} from '../lib/hisshi-similar.mjs';
import {parsePosition} from '../lib/tsume-solver.mjs';
import {createHisshiVerifier,verifyHisshi,verifyHisshiIntroduction,minimizeHisshi,canonicalHisshi,HISSHI_VERSION,withRemainingDefenderHand} from '../lib/hisshi.mjs';
const output=process.argv[2]||'data/hisshi.json';
const logFile=output.replace(/\.json$/,'.generation.jsonl');
const budget={timeoutMs:400,totalMs:2500,screenMs:100,maxPly:7,maxPlyLadder:[7],nodeLimit:100000,defenderHandRule:'remaining-all'};
const target=Number(process.env.HISSHI_COUNT||4);
const mode=process.env.HISSHI_MODE||'seeds';
const existing=mode==='seeds'&&fs.existsSync(output)?JSON.parse(fs.readFileSync(output)):null;
fs.mkdirSync(path.dirname(output),{recursive:true});
const problems=[],excluded=[...(existing?.excluded||[])],seeds=[];
for(const problem of existing?.problems||[]){
 const similar=findHisshiSimilar(problem,problems);
 if(similar)excluded.push({id:problem.id,sfen:problem.sfen,reason:'similar',similarTo:similar.id});
 else problems.push(problem);
}
const seen=new Set(problems.map(problem=>canonicalHisshi(problem.sfen)));
const pieceCount=sfen=>{const p=parsePosition(sfen);return [...Square.all].filter(square=>p.board.at(square)).length;};
const defenderHandKinds=sfen=>{const hand=parsePosition(sfen).hand(Color.WHITE);return handPieceTypes.filter(type=>hand.count(type)>0).length;};
const hasLongMate=proof=>{const answer=proof.answers[proof.correct[0]];return answer.branches.length>=2&&((answer.threat?.length||0)>=3||answer.branches.some(branch=>branch.pv.length>=3||branch.hisshi));};
function consider(sfen,template=null){
 const start=Date.now();let proof,added=false;
 const verificationBudget=template?{...budget,maxPly:11,maxPlyLadder:[11],timeoutMs:5000,totalMs:30000,nodeLimit:1000000}:budget;
 try{sfen=withRemainingDefenderHand(sfen);proof=(template?.kind==='hisshi-introduction'?verifyHisshiIntroduction:verifyHisshi)(sfen,verificationBudget);if(template&&proof.status==='accepted'&&proof.correct[0]!==template.answer)proof={...proof,status:'rejected',reason:'different-answer'};}catch(error){proof={status:'rejected',reason:error.message};}
 const record={sfen,status:proof.status,reason:proof.reason,elapsedMs:Date.now()-start,budget:verificationBudget};
 if(proof.status==='accepted'){
   if(pieceCount(sfen)>=4&&defenderHandKinds(sfen)>=2&&hasLongMate(proof)){
    const reduced=template?{sfen,proof,removed:[]}:minimizeHisshi(sfen,budget),key=canonicalHisshi(reduced.sfen);
    record.finalSfen=reduced.sfen;record.removed=reduced.removed;
    if(reduced.proof.status==='accepted'&&pieceCount(reduced.sfen)>=4&&defenderHandKinds(reduced.sfen)>=2&&hasLongMate(reduced.proof)&&!seen.has(key)){
     const branch=proof.answers[proof.correct[0]].branches?.find(branch=>branch.hisshi);
     const line=template?.kind==='hisshi-introduction'&&branch?[proof.correct[0],branch.move,...branch.pv]:[proof.correct[0]];
     const candidate={...(template?{line,refutations:template.variant?[]:template.refutations||[]}:{}),id:`hisshi-${createHash('sha256').update(key).digest('hex').slice(0,12)}`,sfen:reduced.sfen,kind:template?.kind||'hisshi',hisshiPly:template?.kind==='hisshi-introduction'?3:1,handRule:'remaining-all',source:template?(template.variant?'ユーザー作成を基にした変化':'ユーザー作成'):'独自配置の全着手検証',version:HISSHI_VERSION,budget:verificationBudget,proof:reduced.proof};
     const similar=findHisshiSimilar(candidate,problems);
     if(similar){record.status='rejected';record.reason='similar';record.similarTo=similar.id;}
     else {seen.add(key);problems.push(candidate);added=true;
     console.log(`採択 ${problems.length}: ${reduced.sfen}`);}
    }else record.reason='too-simple-or-duplicate';
   }else record.reason='too-simple';
 }
 fs.appendFileSync(logFile,JSON.stringify(record)+'\n');
 return added;
}
// 乱択モード: HISSHI_MODE=random。段階フィルタ(合法性→初形に即詰みなし→詰めろ手の有無→全受け)で安く落とす。
if(mode==='seeds'){
 const references=JSON.parse(fs.readFileSync(new URL('../data/hisshi-seeds.json',import.meta.url))).seeds;
 for(const reference of references)consider(reference.sfen,reference);
 outer:for(const reference of references){
  const root=parsePosition(reference.sfen);
  for(const square of Square.all){
   const piece=root.board.at(square);if(!piece||piece.color!==Color.WHITE||piece.type===PieceType.KING)continue;
   for(const type of [PieceType.PAWN,PieceType.LANCE,PieceType.KNIGHT,PieceType.SILVER,PieceType.GOLD]){
    if(problems.length>=target)break outer;
    if(type===piece.type)continue;
    const changed=root.clone();changed.board.set(square,new Piece(Color.WHITE,type));
    consider(changed.sfen,{...reference,variant:true});
   }
  }
 }
}else if(mode==='random'){
 const seconds=Number(process.env.HISSHI_SECONDS||120);let seed=Number(process.env.HISSHI_SEED||1);
 const rnd=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
 const pick=a=>a[Math.floor(rnd()*a.length)];
 const attackTypes=[PieceType.GOLD,PieceType.SILVER,PieceType.ROOK,PieceType.BISHOP,PieceType.KNIGHT,PieceType.LANCE,PieceType.PAWN,PieceType.PROM_SILVER,PieceType.HORSE,PieceType.DRAGON];
 const defTypes=[PieceType.GOLD,PieceType.SILVER,PieceType.PAWN,PieceType.LANCE,PieceType.KNIGHT];
 const deadline=Date.now()+seconds*1000,tally={tried:0,illegal:0,accepted:0};
 while(Date.now()<deadline&&problems.length<target){
  tally.tried++;
  const p=parsePosition('9/9/9/9/9/9/9/9/9 b - 1'),kf=pick([1,2,3,7,8,9,4,5,6]);
  const kr=pick([1,1,1,2]);p.board.set(new Square(kf,kr),new Piece(Color.WHITE,PieceType.KING));
  const place=(color,types,n,span)=>{for(let i=0;i<n;i++){const f=Math.min(9,Math.max(1,kf+Math.floor(rnd()*(2*span+1))-span)),r=Math.min(9,Math.max(1,kr+Math.floor(rnd()*(2*span+1))-span));
   const sq=new Square(f,r);if(!p.board.at(sq))p.board.set(sq,new Piece(color,pick(types)));}};
  place(Color.WHITE,defTypes,Math.floor(rnd()*4),2);
  place(Color.BLACK,attackTypes,1+Math.floor(rnd()*3),3);
  for(let i=Math.floor(rnd()*2);i>0;i--)p.hand(Color.BLACK).add(pick([PieceType.GOLD,PieceType.SILVER,PieceType.PAWN,PieceType.ROOK,PieceType.BISHOP,PieceType.KNIGHT,PieceType.LANCE]),1);
  const majors=[...Square.all].filter(sq=>{const x=p.board.at(sq);return x&&x.color===Color.BLACK&&[PieceType.ROOK,PieceType.BISHOP,PieceType.HORSE,PieceType.DRAGON].includes(x.type);}).length;
  if(majors>1)continue;
  let sfen;try{sfen=withRemainingDefenderHand(p.sfen);}catch{tally.illegal++;continue;}
  // 逆算: 受け番で必至になる局面Tを先に探し(1局面の検証で済む)、攻方の最後の手を戻した局面を問題候補にする。
  const verifier=createHisshiVerifier({timeoutMs:300,nodeLimit:60000,maxPly:7});
  const T=parsePosition(sfen.replace(' b ',' w '));
  let isHisshi=false;try{isHisshi=verifier.position(T).status==='correct';}catch{}
  if(!isHisshi)continue;
  tally.hisshiPositions=(tally.hisshiPositions||0)+1;
  const tb=parsePosition(sfen);
  const preds=new Set();
  for(const sq of Square.all){
   const piece=tb.board.at(sq);if(!piece||piece.color!==Color.BLACK||piece.type==='king')continue;
   const dropType=piece.type;
   if(handPieceTypes.includes(dropType)){const q=tb.clone();q.board.remove(sq);q.hand(Color.BLACK).add(dropType,1);preds.add(q.sfen);}
   for(const from of Square.all){
    if(tb.board.at(from))continue;
    const q=tb.clone();q.board.remove(sq);q.board.set(from,piece);
    let mv;try{mv=q.createMoveByUSI(`${from.usi}${sq.usi}`);}catch{continue;}
    if(mv&&q.isValidMove(mv))preds.add(q.sfen);
   }
  }
  const list=[...preds].sort(()=>rnd()-0.5).slice(0,Number(process.env.HISSHI_PREDS||10));
  for(const pred of list){if(problems.length>=target)break;tally.preds=(tally.preds||0)+1;consider(pred);}
 }
 console.log('乱択結果',JSON.stringify(tally),`採択${problems.length}`);
}else{
// Build simple, verified seeds, then add two defending pieces and two hand types.
outer:for(const kingFile of [1,2,3,4])for(const type of [PieceType.GOLD,PieceType.SILVER,PieceType.ROOK,PieceType.BISHOP])for(let file=1;file<=5;file++)for(let rank=2;rank<=5;rank++)for(const hand of ['G','S']){
 const p=parsePosition(`9/9/9/9/9/9/9/9/9 b ${hand} 1`);
 p.board.set(new Square(kingFile,1),new Piece(Color.WHITE,PieceType.KING));
 p.board.set(new Square(file,rank),new Piece(Color.BLACK,type));
 try{if(verifyHisshi(p.sfen,budget).status==='accepted')seeds.push(p);}catch{}
 if(seeds.length>=target)break outer;
}
for(const seed of seeds){
 if(problems.length>=target)break;
 seed.hand(Color.WHITE).add(PieceType.PAWN,1);
 seed.hand(Color.WHITE).add(PieceType.LANCE,1);
 const king=seed.board.findKing(Color.WHITE),choices=[];
 for(const type of [PieceType.PAWN,PieceType.SILVER,PieceType.GOLD])
  for(let file=king.file;file<=Math.min(9,king.file+2);file++)for(let rank=1;rank<=3;rank++){
   const square=new Square(file,rank);if(!seed.board.at(square))choices.push([square,type]);
  }
 let found=0;
 for(let i=0;i<choices.length&&found<2&&problems.length<target;i++)for(let j=i+1;j<choices.length;j++){
  const [a,ta]=choices[i],[b,tb]=choices[j];
  if(a.usi===b.usi||(ta===PieceType.PAWN&&tb===PieceType.PAWN&&a.file===b.file))continue;
  const p=seed.clone();p.board.set(a,new Piece(Color.WHITE,ta));p.board.set(b,new Piece(Color.WHITE,tb));
  if(consider(p.sfen)&&(++found>=2||problems.length>=target))break;
 }
}
}
if(!problems.length)throw new Error('採択なし。既存データは保持しました');
const temp=output+'.tmp';fs.writeFileSync(temp,JSON.stringify({version:HISSHI_VERSION,handRule:'remaining-all',problems,...(excluded.length?{excluded}:{}),...(existing?.pending?{pending:existing.pending}:{})},null,2)+'\n');fs.renameSync(temp,output);
console.log(`${problems.length}問を保存: ${output}`);
