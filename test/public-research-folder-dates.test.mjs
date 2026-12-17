import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import {createPublicResearchStore} from '../lib/public-research.mjs';

test('legacy public folder dates are backfilled by their owner and stay in sync', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'public-folders-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const file = join(dir, 'public.sqlite');
  const db = new Database(file);
  db.exec("CREATE TABLE public_research_folders (owner_id TEXT NOT NULL,id TEXT NOT NULL,parent_id TEXT,name TEXT NOT NULL,author TEXT NOT NULL,tags_json TEXT NOT NULL DEFAULT '[]',PRIMARY KEY(owner_id,id))");
  db.prepare('INSERT INTO public_research_folders VALUES(?,?,?,?,?,?)').run('owner','folder',null,'folder','owner','[]');
  db.close();
  const store = createPublicResearchStore(file);
  t.after(() => store.close());
  const original = '2026-01-01T15:30:00.000Z';
  store.backfillFolderDates('other', {listFolders:()=>[{id:'folder', updatedAt:original}]});
  assert.equal(store.folders()[0].updatedAt, null);
  store.backfillFolderDates('owner', {listFolders:()=>[{id:'folder', updatedAt:original}]});
  assert.equal(store.folders()[0].updatedAt, original);
  const updated = '2026-02-01T00:00:00.000Z';
  store.syncFolder({id:'owner',username:'owner'}, {id:'folder',name:'folder',parentId:null,tags:[],updatedAt:updated});
  assert.equal(store.folders()[0].updatedAt, updated);
});
