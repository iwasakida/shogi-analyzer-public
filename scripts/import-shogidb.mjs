import { acquireProKifuUpdateLock } from '../lib/pro-kifu-daily-update.mjs';
import { mkdir, writeFile, copyFile, rename, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import { readProKifu, tagProKifu } from '../lib/pro-kifu.mjs';
import { latestGameUrls, importShogiDb } from '../lib/import-shogidb.mjs';

const [output = '.data/pro-kifu.json', pageArg = '3', player = ''] = process.argv.slice(2);
const pages = Number(pageArg);
if (!Number.isInteger(pages) || pages < 1 || pages > 10) throw Error('Pages must be between 1 and 10');
const source = player ? 'https://shogidb2.com/player/' + encodeURIComponent(player) : 'https://shogidb2.com/latest';
const lockFile=join(dirname(resolve(output)),'pro-kifu-update.lock');
await mkdir(dirname(lockFile),{recursive:true});
const importLock=await acquireProKifuUpdateLock(lockFile,true);
if(!importLock)throw Error('プロ棋譜の取込処理が既に実行中です。');
try {
  if(!importLock.inherited)await importLock.writeFile(JSON.stringify({pid:process.pid}));
const today = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Tokyo'}).format(new Date());
const existing = await readProKifu(output);
const sourceDir = join(dirname(output), 'pro-kifu-sources', 'shogidb2', Date.now().toString());
await mkdir(sourceDir, {recursive:true});
async function getPage(url) {
  const response = await fetch(url, {signal:AbortSignal.timeout(30000)});
  if (!response.ok) throw Error(`HTTP ${response.status}: ${url}`);
  return {html:await response.text(), cookie:(response.headers.get('set-cookie') || '').split(';')[0]};
}
async function exportData(url, html, cookie) {
  const attr = name => html.match(new RegExp(name + '="([^"]+)"'))?.[1];
  const csrf = html.match(/name="csrf-token" content="([^"]+)"/)?.[1];
  if (!csrf || !attr('data-phx-session') || !attr('data-phx-static')) throw Error('Unsupported page format');
  return new Promise((resolve, reject) => {
    const topic = 'lv:' + attr('id');
    const socket = new WebSocket('wss://shogidb2.com/live/websocket?vsn=2.0.0&_csrf_token=' + encodeURIComponent(csrf), {headers:{Cookie:cookie, Origin:'https://shogidb2.com'}});
    const timer = setTimeout(() => finish(Error('Export timeout')), 30000);
    let settled = false;
    function finish(error, data) { if(settled)return; settled=true; clearTimeout(timer); socket.close(); error ? reject(error) : resolve(data); }
    socket.on('error', error => finish(error));
    socket.on('close', () => {if(!settled)finish(Error('Export connection closed'));});
    socket.on('open', () => socket.send(JSON.stringify(['1','1',topic,'phx_join',{url,params:{_csrf_token:csrf,_mounts:0,_mount_attempts:0,locale:'ja'},session:attr('data-phx-session'),static:attr('data-phx-static')}])));
    socket.on('message', message => {
      try {
        const [, ref,, event, payload] = JSON.parse(message);
        if(event === 'phx_reply' && payload.status !== 'ok') return finish(Error('Export refused'));
        if(event === 'phx_reply' && ref === '1') socket.send(JSON.stringify(['1','2',topic,'event',{type:'click',event:'kif',value:{}}]));
        const events = payload.response?.diff?.e || payload.e || [];
        const data = events.find(([name]) => name === 'kif')?.[1]?.data;
        if(data)finish(null,data);
      } catch(error) {finish(error);}
    });
  });
}
const urls = new Set();
for(let page=1;page<=pages;page++) {
  const {html} = await getPage(source + '?page=' + page);
  await writeFile(join(sourceDir, `latest-${page}.html`), html);
  const found = latestGameUrls(html);
  if(!found.length) {
    if(page===1)throw Error('No game links; library left unchanged');
    break;
  }
  found.forEach(url=>urls.add(url));
  await new Promise(resolve=>setTimeout(resolve,1000));
}
const games=[], rejected=[];
for(const url of urls) {
  if(existing.some(row=>row.sourceUrl===url))continue;
  try {
    const {html,cookie} = await getPage(url);
    const data = await exportData(url,html,cookie);
    await writeFile(join(sourceDir,url.split('/').at(-1)+'.json'),JSON.stringify(data));
    const game = importShogiDb(data,url,today);
    if(player && ![game.blackName,game.whiteName].some(name=>name.normalize('NFKC').replace(/\s/g,'').includes(player.normalize('NFKC').replace(/\s/g,'')))) throw Error('Player does not match');
    games.push(game);
  } catch(error) {rejected.push({url,reason:error.message});}
  await new Promise(resolve=>setTimeout(resolve,1000));
}
const merged=[...new Map([...existing,...games].map(row=>[row.id,row])).values()].sort((a,b)=>b.date.localeCompare(a.date));
const report={source,pages,checked:urls.size,added:merged.length-existing.length,stored:merged.length,latest:merged[0]?.date,rejected};
await writeFile(join(sourceDir,'import-report.json'),JSON.stringify(report,null,2));
if(games.length) {
  if(existing.length)await copyFile(output,output+'.backup-'+Date.now());
  const temporary=output+'.tmp-'+randomUUID();
  await writeFile(temporary,JSON.stringify(merged));
  await rename(temporary,output);
}
const tagging=tagProKifu(output);
console.log(JSON.stringify({...report,rejected:rejected.length,tagging,report:join(sourceDir,'import-report.json')}));

} finally {
  if(!importLock.inherited) {await importLock.close();await unlink(lockFile);}
}
