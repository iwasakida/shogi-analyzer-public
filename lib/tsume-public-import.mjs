import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";

export class TsumePublicImportManager {
  constructor({ sourceDir, dbFile, store }) { this.sourceDir=sourceDir; this.dbFile=dbFile; this.store=store; this.child=null; this.state={status:"idle",phase:"idle"}; mkdirSync(sourceDir,{recursive:true}); }
  start(input={}) {
    if (this.child) return this.state;
    const plies = Array.isArray(input.plies) ? input.plies.filter((n)=>[3,5,7,9,11].includes(Number(n))).map(Number) : [3];
    if (!plies.length) throw Object.assign(new Error("取得する詰み手数を選択してください。"),{status:400});
    const count=Math.min(1000,Math.max(1,Number(input.count||100))),verify=input.verify!==false;
    this.state={status:"running",phase:"starting",plies,count,verify,startedAt:new Date().toISOString()};
    this.child=spawn(process.execPath,["scripts/public-tsume-import-job.mjs",JSON.stringify({sourceDir:this.sourceDir,dbFile:this.dbFile,plies,count,verify})],{cwd:process.cwd(),stdio:["ignore","pipe","pipe"]});
    let buffer="", errors="";
    this.child.stdout.on("data",data=>{buffer+=data;const lines=buffer.split("\n");buffer=lines.pop()||"";for(const line of lines){try{this.state={...this.state,...JSON.parse(line)};}catch{}}});
    this.child.stderr.on("data",data=>{errors+=data;});
    const runningChild=this.child;
    this.child.on("error",error=>{if(this.child!==runningChild)return;this.child=null;this.state={...this.state,status:"error",error:error.message,finishedAt:new Date().toISOString()};});
    this.child.on("exit",code=>{if(this.child!==runningChild)return;this.child=null;const wasCancelled=this.state.status==="cancelling"||code===143;this.state={...this.state,status:code===0?"done":wasCancelled?"cancelled":"error",phase:code===0?"done":wasCancelled?"cancelled":this.state.phase,error:code&& !wasCancelled?(errors.trim()||`取込処理が終了コード${code}で停止しました`):undefined,counts:this.store.stats(),finishedAt:new Date().toISOString()};});
    return this.state;
  }
  cancel(){if(this.child){this.state={...this.state,status:"cancelling",phase:"cancelling"};this.child.kill("SIGTERM");}else this.state={...this.state,status:"cancelled",phase:"cancelled",finishedAt:new Date().toISOString()};return this.state;}
  getState(){return {...this.state,counts:this.store.stats()};}
}
