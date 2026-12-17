import {readFile} from 'node:fs/promises';
import {join} from 'node:path';

export async function readProKifuUpdateLog(root, now=new Date()) {
  const read=async file=>{try{return await readFile(join(root,file),'utf8');}catch(error){if(error.code==='ENOENT')return '';throw error;}};
  const tokyo=new Date(now.getTime()+9*3600000);
  const month=tokyo.toISOString().slice(0,7);
  tokyo.setUTCDate(1);tokyo.setUTCMonth(tokyo.getUTCMonth()-1);
  const months=[month,tokyo.toISOString().slice(0,7)];
  let invalidLines=0;
  const events=[];
  for(const month of months.reverse()) {
    const content=await read(`logs/pro-kifu-update-${month}.jsonl`);
    for(const line of content.split('\n')) {
      if(!line.trim())continue;
      try {const row=JSON.parse(line);if(!row||typeof row.event!=='string')throw Error();events.push(row);}
      catch {invalidLines++;}
    }
  }
  const state=await read('pro-kifu-update-state.json');
  return {state:state?JSON.parse(state):null,events:events.reverse(),invalidLines};
}
