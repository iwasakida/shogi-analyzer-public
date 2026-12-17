import { test } from 'node:test';
import assert from 'node:assert/strict';
import { savedKifuTags, withSavedKifuTags, parseSavedKifuTags, validateSavedKifuTags } from '../lib/saved-kifu-tags.mjs';

test('既存ラベルを複数タグに引き継ぎ、棋譜情報は保持する', () => {
  assert.deepEqual(savedKifuTags({label:'四間飛車VS右玉'}), ['振り飛車','四間飛車','右玉']);
  assert.deepEqual(savedKifuTags({label:'角換わり右玉'}), ['角換わり','右玉']);
  assert.deepEqual(savedKifuTags({label:'雁木'}), ['雁木']);
  const positions=[{sfen:'unchanged'}];
  const migrated=withSavedKifuTags({id:'original',label:'自作の研究',savedAt:123,positions});
  assert.deepEqual(migrated,{id:'original',savedAt:123,positions,tags:['自作の研究']});
  assert.equal(migrated.positions,positions);
});
test('編集した空タグと順序を保持する',()=>{
  assert.deepEqual(savedKifuTags({tags:[],label:'雁木'}),[]);
  assert.deepEqual(savedKifuTags({tags:['右玉','角換わり'],label:'雁木'}),['右玉','角換わり']);
});
test('複数入力と重複を正規化し、上限や不正値は拒否する',()=>{
  assert.deepEqual(parseSavedKifuTags('#振り飛車 三間飛車、石田流 #三間飛車'),['振り飛車','三間飛車','石田流']);
  assert.deepEqual(validateSavedKifuTags(['右玉',' 右玉 ']),['右玉']);
  for(const tags of [null,'tag',[1],[''],['x'.repeat(31)],Array.from({length:13},(_,i)=>`${i}`),['a\nb'],['�']])assert.throws(()=>validateSavedKifuTags(tags));
});
