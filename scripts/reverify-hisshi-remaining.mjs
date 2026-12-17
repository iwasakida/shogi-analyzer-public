import fs from 'node:fs';
import {findHisshiSimilar} from '../lib/hisshi-similar.mjs';
import {withRemainingDefenderHand,verifyHisshi,verifyHisshiIntroduction,HISSHI_VERSION} from '../lib/hisshi.mjs';
const file='data/hisshi.json';
const data=JSON.parse(fs.readFileSync(file));
const budget={timeoutMs:5000,nodeLimit:1000000,maxPly:7};
const problems=[],pending=[],log=[],excluded=[...(data.excluded||[])];
for(const previous of [...data.problems,...(data.pending||[])]){
 const verificationBudget=previous.budget||budget;
 const sfen=withRemainingDefenderHand(previous.sfen),proof=(previous.kind==='hisshi-introduction'?verifyHisshiIntroduction:verifyHisshi)(sfen,verificationBudget);
 const updated={...previous,sfen,handRule:'remaining-all',version:HISSHI_VERSION,budget:verificationBudget,proof};
 log.push({id:previous.id,sfen,status:proof.status,reason:proof.reason,budget:verificationBudget});
 if(proof.status==='accepted'){const similar=findHisshiSimilar(updated,problems);if(similar){excluded.push({id:updated.id,sfen,reason:'similar',similarTo:similar.id});Object.assign(log.at(-1),{status:'excluded',reason:'similar',similarTo:similar.id});}else problems.push(updated);}
 else pending.push({...updated,previousSfen:previous.previousSfen||previous.sfen,previousProof:previous.previousProof||previous.proof});
 console.log(previous.id,proof.status);
}
fs.appendFileSync('data/hisshi.generation.jsonl',log.map(x=>JSON.stringify(x)).join('\n')+'\n');
fs.writeFileSync(file+'.tmp',JSON.stringify({version:HISSHI_VERSION,handRule:'remaining-all',problems,pending,excluded},null,2)+'\n');
fs.renameSync(file+'.tmp',file);
console.log(`出題可能 ${problems.length}問 / 再検証待ち ${pending.length}問`);
