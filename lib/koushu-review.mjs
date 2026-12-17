import Database from "better-sqlite3";
import { Worker } from "node:worker_threads";
import { join } from "node:path";
import { Position } from "tsshogi";
import { listLegalMoves } from "./tsume-solver.mjs";
import { KOUSHU_RULES, KOUSHU_SELECTION_MS, koushuScoreReason, scoreValue } from "./koushu.mjs";
import { koushuCommentary } from "./koushu-commentary.mjs";

export function reviewDB(root) {
  const db = new Database(join(root,"koushu-review.sqlite"));
  db.pragma("busy_timeout = 5000");
  db.exec("CREATE TABLE IF NOT EXISTS reviews(id TEXT PRIMARY KEY, data TEXT NOT NULL, updated TEXT NOT NULL)");
  return {
    get(p) {
      const row=db.prepare("SELECT data FROM reviews WHERE id=?").get(p.id);
      const r=row && JSON.parse(row.data);
      return r?.sfen===p.sfen && r.old===p.bestMove ? r : {id:p.id,sfen:p.sfen,old:p.bestMove};
    },
    save(r) { db.prepare("INSERT OR REPLACE INTO reviews VALUES(?,?,?)").run(r.id,JSON.stringify(r),new Date().toISOString()); },
    close() { db.close(); }
  };
}

// 2026-12-03 遠山雄亮対岡部怜央。自由検討で優勢を保つ別の手が報告された。
const withheld = new Set(["koushu-5ca2b4277f74"]);

export function hasVerifiedSingleAnswer(problem, review) {
  if (withheld.has(problem.id)) return false;
  const savedAlternatives = Object.entries(problem.evaluated || {})
    .filter(([move]) => move !== problem.bestMove)
    .map(([, line]) => line.score);
  if (koushuScoreReason(problem.bestScore, [problem.secondScore, ...savedAlternatives])) return false;
  const searches = [review?.root, review?.confirm].filter(Boolean);
  for (const search of searches) {
    const [first, ...others] = search.lines;
    if (new Set(search.lines.map(line => line.pv?.[0]).filter(Boolean)).size < 3
      || first.pv[0] !== problem.bestMove
      || search.bestmove !== problem.bestMove
      || search.lines.some(line => line.score.bound)
      || koushuScoreReason(scoreValue(first.score), others.map(line => scoreValue(line.score)))) return false;
  }
  for (const [key, search] of Object.entries(review || {})) {
    if (key !== "other" && !key.startsWith("alternative_")) continue;
    const score = scoreValue(search.lines[0]?.score);
    // 比較手を指したあとの評価は相手側から見た値。
    if (score !== null && -score >= KOUSHU_RULES.maxAlternativeExclusive) return false;
  }
  return searches.some(search => search.movetime >= KOUSHU_SELECTION_MS)
    || (problem.analysis?.checkedSingleAnswer === true && problem.analysis?.budget?.mainMs >= KOUSHU_SELECTION_MS);
}

function play(sfen,moves) {
  const pos=Position.newBySFEN(sfen);
  for(const u of moves) {
    const m=pos.createMoveByUSI(u);
    if(!m || !pos.doMove(m))throw Error("Illegal PV: "+u);
  }
  return pos;
}
function mate(sfen,signal) {
  return new Promise((resolve,reject)=>{
    const w=new Worker(new URL("./koushu-review-worker.mjs",import.meta.url),{workerData:sfen,execArgv:[]});
    const stop=()=>{void w.terminate();reject(signal.reason)};
    signal.addEventListener("abort",stop,{once:true});
    w.once("message",resolve);
    w.once("error",reject);
    w.once("exit",()=>{signal.removeEventListener("abort",stop);reject(Error("Mate worker stopped"))});
  });
}

// 一つの探索が完了するたびに保存する。中断した探索だけ次回やり直す。
export async function reviewOne(p,db,engine,{signal,deadline,label=()=>{},threads,rootOnly=false}) {
  const r=db.get(p);
  if(r.ready)return false;
  async function run(key,moves,movetime,multiPv) {
    if(r[key])return true;
    if(Date.now()+movetime+500>deadline)return false;
    signal.throwIfAborted();
    const sfen=play(p.sfen,moves).sfen;
    label("好手の再解析 "+p.id+" "+key);
    await engine.clear();
    signal.throwIfAborted();
    const start=Date.now();
    const v=await engine.go({sfen,movetime,multiPv});
    signal.throwIfAborted();
    if(!v.lines.length || ((key==="root" || key==="confirm") && new Set(v.lines.map(line=>line.pv?.[0]).filter(Boolean)).size<3))throw Error("候補手不足 "+p.id);
    for(const line of v.lines)play(sfen,line.pv);
    r[key]={...v,moves,movetime,elapsed:Date.now()-start,started:new Date(start),engine:engine.name,threads};
    db.save(r);
    return true;
  }
  if(!await run("root",[],KOUSHU_SELECTION_MS,3))return false;
  if (rootOnly) return true;
  const [a,b]=r.root.lines;
  const alt=koushuCommentary(p)?.alternative || r.root.lines.find(l=>l.pv[0]!==p.bestMove).pv[0];
  if(!await run("reply",[p.bestMove],45000,3) || !await run("other",[alt],45000,2))return false;
  r.review=a.pv[0]!==p.bestMove || r.root.bestmove!==p.bestMove || (a.score.type===b.score.type && a.score.value-b.score.value<200);
  if(r.review && !await run("confirm",[],240000,3))return false;
  // 手抜きを仮定できる局面だけで詰みを調べる。探索打ち切りも保存し、不詰みと区別する。
  async function threat(target,moves) {
    if(target.threat)return;
    const after=play(p.sfen,moves);
    if(after.checked){target.threat={status:"check"};db.save(r);return}
    signal.throwIfAborted();
    const passed=after.sfen.replace(/ [bw] /,after.sfen.split(" ")[1]==="b"?" w ":" b ");
    target.threat=await mate(passed,signal);
    signal.throwIfAborted();
    db.save(r);
  }
  await threat(r,[p.bestMove]);
  // 出題時の選択肢と、深く読んで浮上した比較手を両方残す。
  const comparison=new Set([...(p.choices||[]),...(r.confirm||r.root).lines.slice(0,2).map(l=>l.pv[0])]);
  comparison.delete(p.bestMove);
  comparison.delete(r.other.moves[0]);
  for(const u of comparison){
    if(!await run("alternative_"+u,[u],45000,2))return false;
  }
  for(const [key,v] of Object.entries(r)){
    if(key==="other"||key.startsWith("alternative_"))await threat(v,v.moves);
  }
  // 正解を取る手、上位の応手、出題時に載せた応手を重複なく調べる。
  const pos=play(p.sfen,[p.bestMove]);
  const square=p.bestMove.replace(/\+$/,"").slice(-2);
  const captures=new Set(listLegalMoves(pos).filter(m=>m.to.usi===square).map(m=>m.usi));
  const replies=new Set([...captures,...r.reply.lines.map(l=>l.pv[0]),p.pv?.[1]].filter(Boolean));
  for(const u of replies){
    const key=(captures.has(u)?"take_":"defense_")+u;
    const moves=[p.bestMove,u];
    if(!listLegalMoves(play(p.sfen,moves)).length)continue;
    if(!await run(key,moves,45000,2))return false;
    await threat(r[key],[...moves,r[key].lines[0].pv[0]]);
  }
  signal.throwIfAborted();
  r.ready=true;
  db.save(r);
  return true;
}
