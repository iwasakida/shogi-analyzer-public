import {createInterface} from 'node:readline';
const [name='fixture',mode='ok']=process.argv.slice(2);
const lines=createInterface({input:process.stdin});
let timer;
lines.on('line',line=>{
  if(line==='usi')console.log(`id name ${name}\nid author test fixture\nusiok`);
  if(line==='isready'){
    if(mode==='fail')process.exit(1);
    setTimeout(()=>console.log('readyok'),200);
  }
  if(mode==='dual-only'&&line.startsWith('position sfen ')){
    const board=line.split(' ')[2];
    if(!board.includes('K')||!board.includes('k'))process.kill(process.pid,'SIGTERM');
  }
  if(line.startsWith('go '))timer=setTimeout(()=>console.log('info depth 8 multipv 1 score cp 42 nodes 100 pv 7g7f 3c3d\nbestmove 7g7f'),50);
  if(line==='stop'){clearTimeout(timer);console.log('bestmove 7g7f');}
  if(line==='quit')process.exit(0);
});
