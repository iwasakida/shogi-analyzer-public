import test from 'node:test';
import assert from 'node:assert/strict';
import {exportCSA,exportJKFString,importKIF} from 'tsshogi';
// @ts-expect-error Shared browser/server decoder.
import {decodeKifuBytes} from '../lib/decode-kifu.mjs';
import {analyzeKifu} from '../lib/analyze-kifu';
const source='開始日時：2026/10/19 12:00:00\n棋戦：テスト棋戦\n手合割：平手\n先手：先手棋士\n後手：後手棋士\n手数----指手---------消費時間--\n1 ７六歩(77)\n2 ３四歩(33)\n3 投了\n';
for(const [format,exporter] of [['CSA',exportCSA],['JKF',exportJKFString]] as const){
 test(`${format} imports as KIF with players, event, date, moves and result preserved`,()=>{
  const record=importKIF(source);assert(!(record instanceof Error));
  const exported=exporter(record);
  const original=format==='CSA'?exported.replace(/^\$START_TIME:.*$/m,'$START_TIME:2026/10/19 12:00:00'):exported;
  const imported=decodeKifuBytes(Buffer.from(original,'utf8')).text;
  assert.match(imported,/先手：先手棋士/);assert.match(imported,/後手：後手棋士/);assert.match(imported,/棋戦：テスト棋戦/);assert.match(imported,/開始日時：2026\/10\/19/);assert.match(imported,/投了/);
  const before=analyzeKifu(source),after=analyzeKifu(imported);
  assert.deepEqual(after.map(p=>p.sfen),before.map(p=>p.sfen));assert.equal(after[0].blackName,'先手棋士');
 });
}
test('arbitrary JSON and malformed data are rejected',()=>{
 for(const text of ['{"header":{},"foo":"bar"}','{"header":{},"moves":[]}', 'N+A\nN-B\nPI\n+\n+7774XX', '{not valid JSON}'])assert.throws(()=>decodeKifuBytes(Buffer.from(text)));
});
