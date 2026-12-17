import fs from "node:fs";
import {join} from "node:path";
import {Position,formatMove} from "tsshogi";
import {reviewDB} from "../lib/koushu-review.mjs";
import {playableKoushu,readKoushuProblems} from "../lib/koushu-generate.mjs";
import {koushuCommentary} from "../lib/koushu-commentary.mjs";
const dir=process.env.USER_DATA_DIR||".data",db=reviewDB(dir);
const problems=playableKoushu(await readKoushuProblems(join(dir,"koushu-problems.json")));
function notation(sfen,moves) {
  const pos=Position.newBySFEN(sfen);let last;
  return moves.map(u=>{const m=pos.createMoveByUSI(u);const text=formatMove(pos,m,{lastMove:last});pos.doMove(m);last=m;return text}).join("").replaceAll("☗","▲").replaceAll("☖","△").replaceAll("　","");
}
const sections=[];let ready=0,roots=0;
for(const p of problems) {
  const r=db.get(p);
  if(r.ready)ready++;
  if(!r.root)continue;
  roots++;
  const top=(r.confirm||r.root).lines[0].pv[0];
  const rows=["## "+p.id+" "+(r.ready?"解析済み":"途中")+(top!==p.bestMove?" 要確認・第一候補変更":""),[p.source?.blackName,p.source?.whiteName,p.source?.event].filter(Boolean).join("　"),p.sfen,"保存時の正解 "+notation(p.sfen,[p.bestMove]),...(koushuCommentary(p)?.paragraphs||[])];
  for(const [key,v] of Object.entries(r).filter(([,v])=>v?.lines)){
    const label=({root:"出題局面",confirm:"追加検討",reply:"正解に対する応手",other:"比較手",alternative:"別の候補手",take:"正解の駒を取る順",defense:"その他の応手"})[key.split("_")[0]]||key;
    rows.push("### "+label+" "+notation(p.sfen,v.moves)+" （"+(v.elapsed/1000).toFixed(1)+"秒、深さ"+v.depth+"） "+(v.engine||r.engine));
    for(const l of v.lines)rows.push(l.score.type+" "+l.score.value+"　"+notation(p.sfen,[...v.moves,...l.pv])+"　"+l.pv.join(" "));
    if(v.threat)rows.push("詰み探索 "+v.threat.status);
    if(v.threat?.status==="mate"){
      const pos=Position.newBySFEN(p.sfen);
      const moves=v.moves.length===1?v.moves:[...v.moves,v.lines[0].pv[0]];
      for(const u of moves)pos.doMove(pos.createMoveByUSI(u));
      rows.push(notation(p.sfen,moves)+"は詰めろ。手抜き時は"+notation(pos.sfen.replace(/ [bw] /," "+p.sfen.split(" ")[1]+" "),v.threat.pv));
    }
  }
  if(r.threat)rows.push("正解後の詰み探索 "+r.threat.status);
  if(r.threat?.status==="mate"){
    const pos=Position.newBySFEN(p.sfen);pos.doMove(pos.createMoveByUSI(p.bestMove));
    rows.push("手抜き時の詰み筋 "+notation(pos.sfen.replace(/ [bw] /," "+p.sfen.split(" ")[1]+" "),r.threat.pv));
  }
  sections.push(rows.join("\n\n"));
}
db.close();
const status="出題局面 "+roots+" / "+problems.length+"、変化の確認まで完了 "+ready+" / "+problems.length;
fs.writeFileSync(join(dir,"koushu-review.md"),["# 好手問題の解説用資料",status,"評価値は各探索開始時の手番側から見た値。詰み筋の記載がない場合も、不詰みとは限らない。",...sections].join("\n\n"));
console.log(status);
