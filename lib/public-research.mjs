import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { researchPreview } from './research-preview.mjs';

export function createPublicResearchStore(file) {
  mkdirSync(dirname(file), {recursive:true});
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.exec(`CREATE TABLE IF NOT EXISTS public_research (
    id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, project_id TEXT NOT NULL,
    author TEXT NOT NULL, project_json TEXT NOT NULL, published_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    UNIQUE(owner_id,project_id))`);
  db.exec(`CREATE TABLE IF NOT EXISTS public_research_folders (owner_id TEXT NOT NULL,id TEXT NOT NULL,parent_id TEXT,name TEXT NOT NULL,author TEXT NOT NULL,PRIMARY KEY(owner_id,id))`);
  if(!db.prepare("PRAGMA table_info(public_research_folders)").all().some(column=>column.name==="tags_json")) db.exec("ALTER TABLE public_research_folders ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]'");
  if(!db.prepare("PRAGMA table_info(public_research_folders)").all().some(column=>column.name==="updated_at")) db.exec("ALTER TABLE public_research_folders ADD COLUMN updated_at TEXT");
  const decode = row => row && ({id:row.id,ownerId:row.owner_id,projectId:row.project_id,author:row.author,
    publishedAt:row.published_at,updatedAt:row.updated_at,project:JSON.parse(row.project_json)});
  return {
    list() { return db.prepare('SELECT * FROM public_research ORDER BY updated_at DESC,id').all().map(row => {
      const value=decode(row); const preview=researchPreview(value.project); const {nodes,sourceKifu,...project}=value.project;return {...value,project:preview?{...project,preview}:project};
    }); },
    folders() { return db.prepare('SELECT owner_id AS ownerId,id,parent_id AS parentId,name,author,updated_at AS updatedAt,tags_json FROM public_research_folders ORDER BY name').all().map(({tags_json,...folder})=>({...folder,tags:JSON.parse(tags_json)})); },
    backfillFolderDates(userId, personalStore) {
      const update = db.prepare('UPDATE public_research_folders SET updated_at=? WHERE owner_id=? AND id=? AND updated_at IS NULL');
      db.transaction(() => {
        for (const folder of personalStore.listFolders()) update.run(folder.updatedAt, userId, folder.id);
      })();
    },
    publishFolder(user,folderId,personalStore) {
      const folders=personalStore.listFolders();
      if(!folders.some(folder=>folder.id===folderId)) return null;
      const ids=new Set([folderId]);
      for(let size=-1;size!==ids.size;) {size=ids.size;for(const folder of folders)if(ids.has(folder.parentId))ids.add(folder.id);}
      const projects=personalStore.list().filter(project=>ids.has(project.folderId));
      db.transaction(()=>{
        for(const folder of folders.filter(folder=>ids.has(folder.id))) db.prepare('INSERT INTO public_research_folders(owner_id,id,parent_id,name,author,tags_json,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(owner_id,id) DO UPDATE SET parent_id=excluded.parent_id,name=excluded.name,author=excluded.author,tags_json=excluded.tags_json,updated_at=excluded.updated_at').run(user.id,folder.id,folder.id===folderId?null:folder.parentId,folder.name,user.username,JSON.stringify(folder.tags||[]),folder.updatedAt);
        for(const project of projects) {
          const value=personalStore.get(project.id),now=new Date().toISOString();
          db.prepare(`INSERT INTO public_research VALUES(?,?,?,?,?,?,?) ON CONFLICT(owner_id,project_id) DO UPDATE SET author=excluded.author,project_json=excluded.project_json,updated_at=excluded.updated_at`).run(randomUUID(),user.id,value.id,user.username,JSON.stringify(value),now,now);
        }
      })();
      return {ok:true,projects:projects.length};
    },
    syncFolder(user,folder) {
      const parent = folder.parentId && db.prepare('SELECT id FROM public_research_folders WHERE owner_id=? AND id=?').get(user.id,folder.parentId);
      db.prepare('UPDATE public_research_folders SET name=?,parent_id=?,author=?,tags_json=?,updated_at=? WHERE owner_id=? AND id=?')
        .run(folder.name,parent ? folder.parentId : null,user.username,JSON.stringify(folder.tags||[]),folder.updatedAt,user.id,folder.id);
    },
    syncOwner(user,personalStore) {
      const folders = new Map(personalStore.listFolders().map(folder=>[folder.id,folder]));
      db.transaction(()=>{
        for(const {id} of db.prepare('SELECT id FROM public_research_folders WHERE owner_id=?').all(user.id)) {
          if(!folders.has(id)) db.prepare('DELETE FROM public_research_folders WHERE owner_id=? AND id=?').run(user.id,id);
        }
        for(const {id} of db.prepare('SELECT id FROM public_research_folders WHERE owner_id=?').all(user.id)) this.syncFolder(user,folders.get(id));
        for(const row of db.prepare('SELECT id,project_id,project_json FROM public_research WHERE owner_id=?').all(user.id)) {
          const project=personalStore.get(row.project_id);
          if(!project) db.prepare('DELETE FROM public_research WHERE owner_id=? AND id=?').run(user.id,row.id);
          else if(JSON.stringify(project)!==row.project_json) this.syncExisting(user,project);
        }
      })();
    },
    get: id => decode(db.prepare('SELECT * FROM public_research WHERE id=?').get(id)),
    publish(user,project) {
      const now=new Date().toISOString();
      db.prepare(`INSERT INTO public_research VALUES(?,?,?,?,?,?,?) ON CONFLICT(owner_id,project_id)
        DO UPDATE SET author=excluded.author,project_json=excluded.project_json,updated_at=excluded.updated_at`)
        .run(randomUUID(),user.id,project.id,user.username,JSON.stringify(project),now,now);
      return decode(db.prepare('SELECT * FROM public_research WHERE owner_id=? AND project_id=?').get(user.id,project.id));
    },
    syncExisting(user,project) {
      return db.prepare('UPDATE public_research SET author=?,project_json=?,updated_at=? WHERE owner_id=? AND project_id=?')
        .run(user.username,JSON.stringify(project),new Date().toISOString(),user.id,project.id).changes;
    },
    unpublishFolder(folderId,userId) {
      const folders=this.folders().filter(folder=>folder.ownerId===userId);
      if(!folders.some(folder=>folder.id===folderId)) return false;
      const ids=new Set([folderId]);
      for(let size=-1;size!==ids.size;) {size=ids.size;for(const folder of folders)if(ids.has(folder.parentId))ids.add(folder.id);}
      db.transaction(()=>{
        for(const item of this.list().filter(item=>item.ownerId===userId&&ids.has(item.project.folderId))) db.prepare('DELETE FROM public_research WHERE id=? AND owner_id=?').run(item.id,userId);
        for(const id of ids) db.prepare('DELETE FROM public_research_folders WHERE id=? AND owner_id=?').run(id,userId);
      })();
      return true;
    },
    // 退会した人の公開研究とフォルダーをすべて消す（2026-11-28）
    removeOwner(userId) { return db.transaction(()=>db.prepare('DELETE FROM public_research WHERE owner_id=?').run(userId).changes + db.prepare('DELETE FROM public_research_folders WHERE owner_id=?').run(userId).changes)(); },
    unpublish(id,userId) { return db.prepare('DELETE FROM public_research WHERE id=? AND owner_id=?').run(id,userId).changes > 0; },
    close: () => db.close(),
  };
}
export async function handlePublicResearchApi(req,res,url,{user,personalStore,publicStore}) {
  const send=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
  const [, , id, action, ...extra]=url.pathname.split('/').filter(Boolean);
  if(req.method==='GET') { const result=id==='folders'?publicStore.folders():id?publicStore.get(id):publicStore.list();send(result?200:404,result||{error:'公開研究が見つかりません。'});return; }
  if(req.method==='POST'&&!id) {
    let raw='';for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>4096){send(413,{error:'データが大きすぎます。'});return;}}
    let input;try{input=JSON.parse(raw);}catch{send(400,{error:'JSON形式が不正です。'});return;}
    if(typeof input?.folderId==='string') {const result=publicStore.publishFolder(user,input.folderId,personalStore);send(result?201:404,result||{error:'自分のフォルダーのみ公開できます。'});return;}
    const project=personalStore.get(typeof input?.projectId==='string'?input.projectId:'');
    if(!project){send(404,{error:'自分の研究のみ公開できます。'});return;}
    send(201,publicStore.publish(user,project));return;
  }
  if (req.method === 'POST' && id && action === 'duplicate' && !extra.length) {
    const published = publicStore.get(id);
    if (!published) { send(404,{error:'公開研究が見つかりません。'}); return; }
    let raw = '';
    for await (const chunk of req) {
      raw += chunk;
      if (Buffer.byteLength(raw) > 4096) { send(413,{error:'データが大きすぎます。'}); return; }
    }
    let input;
    try { input = JSON.parse(raw); }
    catch { send(400,{error:'JSON形式が不正です。'}); return; }
    const folderId = input?.folderId;
    if (folderId !== null && typeof folderId !== 'string') { send(400,{error:'複製先を選んでください。'}); return; }
    if (folderId !== null && !personalStore.listFolders().some(folder => folder.id === folderId)) {
      send(404,{error:'複製先のフォルダーが見つかりません。'}); return;
    }
    const copy = personalStore.copyPublished(published.project, folderId);
    send(201,{id:copy.id,folderId:copy.folderId});return;
  }
  if(req.method==='DELETE'&&id==='folders'){const folderId=url.pathname.split('/').filter(Boolean)[3];send(publicStore.unpublishFolder(folderId,user.id)?200:404,{ok:true});return;}
  if(req.method==='DELETE'&&id){send(publicStore.unpublish(id,user.id)?200:404,{ok:true});return;}
  send(405,{error:'Method Not Allowed'});
}
