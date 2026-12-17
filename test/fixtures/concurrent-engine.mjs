import { createInterface } from "node:readline";
import { appendFileSync } from "node:fs";
import { parsePosition, listLegalMoves } from "../../lib/tsume-solver.mjs";
const [trace,name="concurrent fixture",mode="ok"]=process.argv.slice(2);
let sfen="",timer,endTimer,depth=0,multiPv=1,stopped=false;
const stop=()=>{clearInterval(timer);clearTimeout(endTimer);timer=null;};
createInterface({input:process.stdin}).on("line",line=>{
  appendFileSync(trace,JSON.stringify({pid:process.pid,name,line})+"\n");
  if(line==="usi")console.log(`id name ${name}\nid author concurrency test\nusiok`);
  if(line==="isready") {
    if(mode==="fail")process.exit(1);
    if(mode!=="hang-ready"||!stopped)console.log("readyok");
  }
  if(line.startsWith("position sfen "))sfen=line.slice(14);
  if(line.startsWith("setoption name MultiPV value "))multiPv=Number(line.split(" ").at(-1));
  const pv=()=>sfen.split(" ")[1]==="w"?"3c3d 7g7f":"7g7f 3c3d";
  const best=()=>{stop();console.log("bestmove "+pv().split(" ")[0]);};
  if(line.startsWith("go ")) {
    stop();depth=0;
    const position=parsePosition(sfen),moves=listLegalMoves(position).slice(0,multiPv);
    timer=setInterval(()=>{depth++;for(let i=0;i<moves.length;i++)console.log(`info depth ${depth} multipv ${i+1} score cp ${process.pid-i} nodes 100 pv ${multiPv===1?pv():moves[i].usi}`);},40);
    const duration=line.match(/^go movetime (\d+)/)?.[1];
    if(duration)endTimer=setTimeout(best,Number(duration));
  }
  if(line==="stop"){stopped=true;best();}
  if(line==="quit")process.exit(0);
});
