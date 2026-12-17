"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Position, type Move } from 'tsshogi';
import { hisshiCatalog, type HisshiProblem as Problem, type HisshiProof as Proof } from '../lib/next-problem-catalog';
import { NextProblemSetup } from './NextProblemSetup';
import { PositionPreview } from './PositionPreview';
import { snapshotFromSFEN } from '../lib/analyze-kifu';
import { useNextStatusFilter } from "../hooks/use-next-status-filter";
import { TsumeBoard, type TsumeBoardRendererProps } from './tsume/TsumePractice';
import { displayPv } from '../lib/shogi-notation';
import { useTsumeApi } from '../hooks/use-tsume';
import { useTsumeSettings } from './tsume/TsumeSettings';
import { listLegalMoves } from '../lib/tsume-client';
import { accountStorage } from '../lib/browser-account.mjs';
import { syncUserRecord } from '../lib/user-records-client.mjs';
import dataset from '../data/hisshi.json';
import styles from './HisshiPractice.module.css';
import { nextMoveVariationPositions } from '../lib/next-move-review';
import type { AnalyzedPosition } from '../lib/analyze-kifu';
import { formatElapsed } from '../lib/format-elapsed';
import { focusWithoutScroll, useArrowSteps } from '../hooks/use-arrow-steps';
import { AnswerRevealNotice, HintNote, ReplayNav } from './NextProblemParts';
import { hintMovesWithAnswer, seededShuffle } from '../lib/next-move-hint';

// 出題画面の「狙い」には、解く人の学びになる手筋・決まり形だけを出す（2026-11-27 ユーザー判断）。
// 紛れ・簡素な配置・詰みの深さ・受けが多彩・駒取りなどは作成段階の採点用なので出さない。
const LESSON_TAGS = ['送りの手筋','捨て駒','不成','遠くからの必死','一間竜','腹銀','挟撃','両王手','二つの詰めろ'];
const lessonTags = (problem:{score?:{tags:string[]}}) => LESSON_TAGS.filter((tag)=>problem.score?.tags?.includes(tag));
type Entry = {status:string;seconds:number;answer:string;attempts:number;at:string};
// 同梱の問題を最初に表示し、未操作時に作られた問題を含む最新の一覧をサーバーから読み込む（2026-11-27）
const bundledProblems:Problem[]=dataset.problems;
const storageKey='shogi-analyzer:hisshi:history-v1';
// ヒントの紛らわしい手（2026-11-28）：検証済みの不正解の手から、正解と同じ駒を打つ手、玉に近い所へ指す手を優先して2手選ぶ。同じ条件の手は問題ごとに決まる順で選ぶ
function hisshiHintMoves(sfen:string,proof:Proof|null|undefined,seed:string){
  const correct=proof?.correct[0];
  if(!proof||!correct)return [];
  const rows=sfen.split(' ')[0].split('/');
  let king:[number,number]|null=null;
  rows.forEach((row,rank)=>{let file=9;for(const char of row.replace(/\+/g,'')){if(/\d/.test(char))file-=Number(char);else{if(char==='k')king=[file,rank+1];file--;}}});
  const target=(usi:string)=>{const m=/([1-9])([a-i])\+?$/.exec(usi);return m?[Number(m[1]),'abcdefghi'.indexOf(m[2])+1]:null;};
  const distance=(usi:string)=>{const to=target(usi);return to&&king?Math.max(Math.abs(to[0]-king[0]),Math.abs(to[1]-king[1])):9;};
  const dropPiece=(usi:string)=>usi.includes('*')?usi[0]:'';
  const wrong=seededShuffle(Object.entries(proof.answers).filter(([,answer])=>answer?.status==='incorrect').map(([usi])=>usi),seed)
    .sort((a,b)=>Number(dropPiece(b)===dropPiece(correct))-Number(dropPiece(a)===dropPiece(correct))||distance(a)-distance(b));
  return hintMovesWithAnswer(sfen,correct,wrong,seed);
}
export function HisshiPractice({renderBoard,selection,onSetupNavigationChange,onInvestigate,investigationActive=false,initialProblem=null,onOpenLibrary}:{onInvestigate?:(positions:AnalyzedPosition[],flipped:boolean)=>void;investigationActive?:boolean;initialProblem?:Problem|null;onOpenLibrary:()=>void;selection:ReactNode;onSetupNavigationChange:(back:(()=>void)|null,fromHistory?:boolean)=>void;renderBoard:(props:TsumeBoardRendererProps)=>ReactNode}) {
  const [problem,setProblem]=useState<Problem|null>(initialProblem);
  const [history,setHistory]=useState<Record<string,Entry>>({});
  const [catalogLoading,setCatalogLoading]=useState(true),[historyLoading,setHistoryLoading]=useState(true);
  const [filter,setFilter] = useNextStatusFilter("hisshi");
  const [historyOpen,setHistoryOpen]=useState(false);
  const [fromHistory,setFromHistory]=useState(false);
  const [flipped,setFlipped]=useState(false);
  const [dialogOpen,setDialogOpen]=useState(false);
  // 結果のダイアログは、正解のときと最初に必死にならない手を指したときに出す（2026-11-28、好手問題・詰将棋とそろえる）
  const [dialogKind,setDialogKind]=useState<'correct'|'wrong'>('correct');
  const [wrongMove,setWrongMove]=useState('');
  const [answer,setAnswer]=useState('');
  const [message,setMessage]=useState('');
  const [storageError,setStorageError]=useState('');
  const [assisted,setAssisted]=useState(false);
  const [hintFor,setHintFor]=useState<string|null>(null);
  const [training,setTraining]=useState(false),[busy,setBusy]=useState(false);
  const [pendingDefense,setPendingDefense]=useState<{sfen:string;line:string[]}|null>(null);
  const epoch=useRef(0),investigationStarted=useRef<number|null>(null);
  const [problems,setProblems]=useState<Problem[]>(() => {
    const cached = hisshiCatalog.cached();
    return cached?.length ? cached : bundledProblems;
  });
  useEffect(() => {
    let active = true;
    hisshiCatalog.load().then(list => { if (active && list.length) setProblems(list); }).catch(() => {}).finally(()=>{if(active)setCatalogLoading(false);});
    return () => { active = false; };
  }, []);
  const {solve,cancelCurrent}=useTsumeApi();
  const {settings:{defenseSeconds}}=useTsumeSettings();
  const [revealed,setRevealed]=useState(false);
  const [started,setStarted]=useState(()=>initialProblem?Date.now():0);
  const [elapsed,setElapsed]=useState(0);
  const [line,setLine]=useState<string[]>([]);
  const [ply,setPly]=useState(0);
  useEffect(()=>{try{const saved=JSON.parse(accountStorage.getItem(storageKey)||'{}');if(saved&&typeof saved==='object'&&!Array.isArray(saved)){const migrated=Object.fromEntries(Object.entries(saved).map(([id,entry])=>[id,entry&&typeof entry==='object'&&(entry as Entry).status==='assisted'?{...entry,status:'incorrect'}:entry])) as Record<string,Entry>;setHistory(migrated);if(JSON.stringify(saved)!==JSON.stringify(migrated))accountStorage.setItem(storageKey,JSON.stringify(migrated));}}catch{setStorageError('回答履歴を読み込めませんでした。');}
    // 回答履歴はサーバーにも置き、ほかの端末の記録と合わせる（lib/user-records.mjs）
    let active=true;void syncUserRecord<Record<string,Entry>>('hisshi-history').then(({value})=>{if(active&&value&&typeof value==='object')setHistory(value);}).finally(()=>{if(active)setHistoryLoading(false);});return()=>{active=false;};},[]);
  useEffect(()=>{if(!problem||answer||revealed||wrongMove||investigationActive)return;const timer=setInterval(()=>setElapsed(Math.floor((Date.now()-started)/1000)),1000);return()=>clearInterval(timer);},[problem,answer,revealed,wrongMove,started,investigationActive]);
  const returnToSetup = useCallback(() => {
    epoch.current++;
    void cancelCurrent();
    setBusy(false);
    setProblem(null);
    setFromHistory(false);
  }, [cancelCurrent]);
  useEffect(() => {
    onSetupNavigationChange(problem ? returnToSetup : null, fromHistory);
    return () => onSetupNavigationChange(null);
  }, [problem, fromHistory, onSetupNavigationChange, returnToSetup]);
  useEffect(()=>()=>{epoch.current++;},[]);
  useEffect(()=>{
    if(investigationActive)investigationStarted.current=Date.now();
    else if(investigationStarted.current!==null){const duration=Date.now()-investigationStarted.current;setStarted(start=>start+duration);investigationStarted.current=null;}
  },[investigationActive]);
  const available=problems.filter(p=>filter==='all'||(filter==='unanswered'?!history[p.id]:history[p.id]?.status===filter));
  function open(p:Problem){setDialogOpen(false);setDialogKind('correct');setWrongMove('');setHintFor(null);setProblem({...p});setAnswer('');setMessage('');setAssisted(false);setTraining(false);setPendingDefense(null);setBusy(false);epoch.current++;void cancelCurrent();setRevealed(false);setLine([]);setPly(0);setStarted(Date.now());setElapsed(0);}
  function next(){const pool=available.filter(p=>p.id!==problem?.id);const choices=pool.length?pool:available;if(choices.length)open(choices[Math.floor(Math.random()*choices.length)]);else returnToSetup();}
  function record(status:string,move:string,increment=true){if(!problem)return;const updated={...history,[problem.id]:{status,answer:move,seconds:Math.floor((Date.now()-started)/1000),attempts:(history[problem.id]?.attempts||0)+(increment?1:0),at:new Date().toISOString()}};setHistory(updated);try{accountStorage.setItem(storageKey,JSON.stringify(updated));setStorageError('');}catch{setStorageError('回答履歴を保存できませんでした。');}void syncUserRecord('hisshi-history',updated);}
  async function respond(currentSfen:string,played:string[]){
    if(!problem)return;
    const token=++epoch.current;
    setBusy(true);setPendingDefense({sfen:currentSfen,line:played});setMessage('AIが応手を考えています…');
    try{
      const position=Position.newBySFEN(currentSfen);if(!position)throw new Error('局面を読み込めませんでした。');
      const legal=listLegalMoves(position);
      if(!legal.length){setAnswer(played.at(-1)||'');setPendingDefense(null);setMessage('詰みましたが、先に不正解の手を指したため、正解としては記録しません。');return;}
      const result=legal.length===1?null:await solve({sfen:currentSfen,attacker:'black',maxPly:11,purpose:'hisshi-defense',training:true,
        problemId:problem.id,playedPly:played.length,timeoutMs:defenseSeconds*1000,requestId:crypto.randomUUID()});
      if(epoch.current!==token)return;
      const usi=legal.length===1?legal[0].usi:result?.status==='practice'?result.pv[0]:null;
      const defense=usi?position.createMoveByUSI(usi):null;
      if(!defense||!position.isValidMove(defense)||!position.doMove(defense))throw new Error(result?.failure?.userMessage||'AIの合法な応手を取得できませんでした。');
      setLine([...played,defense.usi]);setPly(played.length+1);setPendingDefense(null);
      const canContinue=listLegalMoves(position).length>0;
      if(!canContinue)setAnswer(played.at(-1)||'');
      setMessage(`玉方が${displayPv(currentSfen,[defense.usi])[0]}と応じました。${canContinue?'あなたの手番です。練習を続けられます。':'指せる手がなくなりました。一手戻すか、最初からやり直してください。'}`);
    }catch(error){if(epoch.current===token)setMessage(`${error instanceof Error?error.message:'応手の解析に失敗しました。'} 現在の局面から応手を再解析できます。`);}
    finally{if(epoch.current===token)setBusy(false);}
  }
  function commit(move:Move){if(!problem||answer||revealed||busy)return;const result=activeProof?.answers[move.usi];
    if(!training&&(!result||result.status==='pending')){setMessage('判定保留：この手の検証が完了していません。成績には記録しません。');return;}
    const played=[...line.slice(0,ply),move.usi];
    if(training||result?.status!=='correct'){
      const position=Position.newBySFEN(sfen),attack=position?.createMoveByUSI(move.usi);
      if(!position||!attack||!position.isValidMove(attack)||!position.doMove(attack))return;
      if(!training){record('incorrect',move.usi,!assisted);setWrongMove(move.usi);setDialogKind('wrong');setDialogOpen(true);}
      setTraining(true);setLine(played);setPly(played.length);void respond(position.sfen,played);return;
    }
    const continuation=result.branches?.find(branch=>branch.hisshi);
    if(continuation){
      const position=Position.newBySFEN(sfen),attack=position?.createMoveByUSI(move.usi);
      if(!position||!attack||!position.isValidMove(attack)||!position.doMove(attack))return;
      const defense=position.createMoveByUSI(continuation.move);
      if(!defense||!position.isValidMove(defense)||!position.doMove(defense)){setMessage('応手を適用できませんでした。最初からやり直してください。');return;}
      setLine([...played,continuation.move]);setPly(played.length+1);
      setMessage('玉方が応じました。あなたの手番です。必死をかけてください。');return;
    }
    setAnswer(move.usi);setLine(played);setPly(played.length);
    setDialogKind('correct');setDialogOpen(true);setMessage('');record(assisted?'incorrect':'correct',move.usi,!assisted);
  }
  const activeProof=(line.length>=2?problem?.proof.answers[line[0]]?.branches?.find(branch=>branch.move===line[1])?.hisshi:null)||problem?.proof;
  const correct=activeProof?.correct[0]||'';
  const review=revealed||Boolean(answer);
  let sfen=problem?.sfen||'';
  if(problem){const p=Position.newBySFEN(sfen)!;for(const usi of line.slice(0,ply)){const m=p.createMoveByUSI(usi);if(!m||!p.doMove(m))break;}sfen=p.sfen;}
  const result=activeProof?.answers[answer];
  const hintMoves=problem&&hintFor===sfen&&!review&&!training?hisshiHintMoves(sfen,activeProof,problem.id):[];
  const introduction=problem?.kind==='hisshi-introduction';
  // 解答の手順は ← → キーでも動かせる（2026-11-28）
  const stepLine=useCallback((delta:-1|1)=>setPly(value=>Math.max(0,Math.min(line.length,value+delta))),[line.length]);
  useArrowSteps(revealed&&line.length>1&&!busy&&!dialogOpen,stepLine);
  // 読み筋の再生は、次の一手の3つの問題形式で同じ部品（ReplayNav）を使う。スマホは盤のすぐ下、広い画面は右の説明欄（2026-11-28）
  const replaySteps=(className:string)=>problem&&revealed&&line.length>1&&<ReplayNav className={className} label="解答の手順" index={ply} total={line.length} move={ply>0?displayPv(problem.sfen,line.slice(0,ply)).at(-1):undefined} onStep={stepLine}/>;
  const wrongText=problem&&wrongMove?`${displayPv(problem.sfen,[wrongMove])[0]||wrongMove}では必死になりません。AIの応手で続きを練習できます。`:'';
  const assistedNote=assisted?'ヒント・解答表示・やり直しのいずれかを使ったため、正解としては記録しません。':'';
  const progressMessage=message||(!answer&&!hintMoves.length?(introduction&&!line.length?'王手の導入手から、相手玉を必死に導いてください。':'相手玉に必死をかけてください。'):'');
  return <section className={`hisshi-practice ${styles.root}`} aria-label="次の一手・必死問題" data-problem-id={problem?.id||""} data-sfen={sfen}>
    {!problem?<NextProblemSetup
      selection={selection}
      description="1手で必死をかける問題と、王手の導入から必死へ導く問題を出題します。"
      statusHeadingId="hisshi-status-heading"
      statusFilter={filter}
      onStatusChange={setFilter}
      availableCount={available.length}
      loading={catalogLoading||historyLoading}
      historyCount={Object.keys(history).length}
      historyOpen={historyOpen}
      historyControlsId="hisshi-answer-history"
      onToggleHistory={()=>setHistoryOpen(open=>!open)}
      onOpenLibrary={onOpenLibrary}
      onStart={next}
      statusNotice={!problems.length?<p className="problem-wizard-notice" role="status">現在、出題可能な問題がありません。</p>:null}
      historyPanel={historyOpen&&<section className="practice-history-panel next-answer-history" id="hisshi-answer-history" aria-label="必死問題の回答履歴">
        <h3>回答履歴</h3><p className="practice-history-note">各問題の最新の回答を表示します。</p>
        {!Object.keys(history).length&&<p className="practice-history-empty">回答すると、ここに履歴が残ります。</p>}
        {Object.entries(history).sort((a,b)=>b[1].at.localeCompare(a[1].at)).map(([id,entry])=>{
          const p=problems.find(item=>item.id===id);
          return <article className="next-answer-history-entry" key={id}>
            <div><strong className={entry.status==='correct'?'history-correct':''}>{({correct:'自力正解',incorrect:'不正解'} as Record<string,string>)[entry.status]||'記録あり'}</strong>
              <time dateTime={entry.at}>{new Date(entry.at).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})}</time>
              <p>{p?`問題 ${problems.indexOf(p)+1}`:'今は出題していない問題'} · 回答 {p&&entry.answer?displayPv(p.sfen,[entry.answer]).join(' '):entry.answer||'未回答'}</p>
              <small>挑戦 {entry.attempts}回 · {entry.seconds}秒</small>{p&&<button type="button" onClick={()=>{setFromHistory(true);open(p);}}>もう一度解く</button>}
            </div>
            {p&&<div className="next-answer-history-preview"><PositionPreview position={snapshotFromSFEN(p.sfen)} flipped={p.sfen.split(' ')[1]==='w'} label="回答した問題の局面"/></div>}
          </article>;
        })}
      </section>}
    />:<>
      <div className="tsume-workspace"><section className="panel tsume-problem">
        <header className="tsume-problem-info"><strong>{introduction?'必死への導入（3手）':'1手必死'}</strong><time dateTime={`PT${elapsed}S`}>{formatElapsed(elapsed * 1000)}</time><i className="ready">{busy?'解析中':review?'判定終了':'あなたの手番'}</i></header>
        <TsumeBoard sfen={sfen} flipped={flipped} attacker="black" disabled={review||busy||sfen.split(' ')[1]!=='b'} checkingOnly={false} onMove={commit} onFlippedChange={setFlipped} renderBoard={props=>renderBoard(hintMoves.length?{...props,candidatePvs:hintMoves.map(usi=>[usi]),unrankedCandidates:true}:props)}/>
        {replaySteps('next-steps-board')}
        <div className="tsume-actions" aria-label="問題操作">
          <button type="button" onClick={()=>open(problem)}>最初から</button>
          <button type="button" disabled={!line.length} onClick={()=>{epoch.current++;void cancelCurrent();setBusy(false);setPendingDefense(null);const keep=Math.max(0,line.length-(line.length%2?1:2));setAssisted(true);setDialogOpen(false);setAnswer('');setRevealed(false);setLine(line.slice(0,keep));setPly(keep);setMessage(keep?'一手前に戻しました。あなたの手番です。':'初期局面に戻しました。');}}>一手戻す</button>
          <button type="button" disabled={review||busy||training||sfen.split(' ')[1]!=='b'||hintFor===sfen||!hisshiHintMoves(sfen,activeProof,problem.id).length} onClick={()=>{setAssisted(true);setHintFor(sfen);setMessage('');}}>ヒント</button>
          <button type="button" disabled={revealed||busy} onClick={()=>{epoch.current++;void cancelCurrent();setPendingDefense(null);setAssisted(true);setRevealed(true);if(!answer)record('incorrect','',!assisted);setMessage('');const solution=problem.line||[correct];setLine(solution);setPly(solution.length);}}>解答</button>
          <button type="button" disabled={busy||!onInvestigate} onClick={()=>{
            const positions=nextMoveVariationPositions(problem.sfen,line.slice(0,ply));
            if(positions.length!==ply+1){setMessage('局面を検討画面で開けませんでした。');return;}
            epoch.current++;void cancelCurrent();
            if(!answer){if(!assisted&&!training)record('incorrect','');setAssisted(true);}
            onInvestigate?.(positions,flipped);
          }}>自由検討</button>
          <button type="button" className="primary" onClick={next}>次の問題</button>
        </div>
        <aside className="tsume-assist">
          {/* 結果の表示は、棋譜からの問題・好手問題・詰将棋と同じカード（next-result-card）にそろえる（2026-11-28） */}
          {!revealed&&!training&&result?.status==='correct'&&<section role="status" className="next-result-card correct">
            <strong>{assisted?'正解手':'正解'}</strong>
            {assistedNote&&<p className="next-judgement-reason next-assisted-note">
              <span className="next-assisted-note-full">{assistedNote}</span>
              <span className="next-assisted-note-short">正解としては記録しません。</span>
            </p>}
          </section>}
          {wrongMove&&!answer&&!revealed&&<section role="status" className="next-result-card wrong"><strong>不正解</strong><p className="next-judgement-reason">{wrongText}</p></section>}
          {revealed&&<AnswerRevealNotice />}
          {(revealed||result?.status==='correct')&&Boolean(lessonTags(problem).length)&&<p className="tsume-hint">狙い：{lessonTags(problem).join('・')}</p>}
          {!revealed&&progressMessage&&<p role="status" className={`tsume-message tsume-progress-message ${result?.status==='incorrect'||result?.status==='off-topic'?'wrong':''}`}>{progressMessage}</p>}
          <HintNote sfen={sfen} moves={hintMoves}/>
          {pendingDefense&&!busy&&<button type="button" onClick={()=>void respond(pendingDefense.sfen,pendingDefense.line)}>応手を再解析</button>}
          {revealed&&line.length>1&&<><p>手順：{displayPv(problem.sfen,line).join(' ')} </p>{replaySteps('next-steps-side')}</>}
        </aside>
      </section></div>
      {dialogOpen&&<div className="tsume-correct-dialog-backdrop"><div className={`tsume-correct-dialog ${dialogKind==='wrong'?'tsume-incorrect-dialog':''}`} role="dialog" aria-modal="true" aria-labelledby="hisshi-correct-title" aria-describedby={dialogKind==='wrong'||assistedNote?'hisshi-correct-description':undefined} onKeyDown={event=>{if(event.key==='Escape')setDialogOpen(false);if(event.key==='Tab'){const buttons=Array.from(event.currentTarget.querySelectorAll('button'));const first=buttons[0],last=buttons[buttons.length-1];if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}}}}>
        {dialogKind==='wrong'?<>
          <div className="tsume-correct-dialog-heading"><span aria-hidden="true">✗</span><h2 id="hisshi-correct-title">不正解</h2></div>
          <p id="hisshi-correct-description">{wrongText}</p>
          <div className="tsume-correct-dialog-actions"><button type="button" ref={focusWithoutScroll} className="primary" onClick={next}>次の問題</button><button type="button" onClick={()=>setDialogOpen(false)}>続けて練習する</button></div>
        </>:<>
          <div className="tsume-correct-dialog-heading"><span aria-hidden="true">✓</span><h2 id="hisshi-correct-title">{assisted?'正解手':'正解'}</h2></div>
          {assistedNote&&<p id="hisshi-correct-description">{assistedNote}</p>}
          <div className="tsume-correct-dialog-actions"><button type="button" ref={focusWithoutScroll} className="primary" onClick={next}>次の問題</button><button type="button" onClick={()=>setDialogOpen(false)}>手順を見直す</button></div>
        </>}
      </div></div>}

    </>}
    {storageError&&<p role="alert">{storageError}</p>}
  </section>;
}
