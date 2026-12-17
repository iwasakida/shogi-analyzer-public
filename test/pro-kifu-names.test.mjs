import test from 'node:test';
import assert from 'node:assert/strict';
import {importKIF,RecordMetadataKey} from 'tsshogi';
import {normalizeProPlayerName,normalizeProEvent,normalizeProKifu,normalizeProKoushuSource,proKifuSearchKey} from '../lib/pro-kifu-names.mjs';
import {importGsdb} from '../lib/import-pro-kifu.mjs';

test('aliases, titles, spelling variants and Japanese spacing converge without guessing ambiguous names',()=>{
 for(const name of ['Habu Yoshiharu','Yoshiharu Habu','Habu Yohsiharu','Ryuo Yoshiharu Habu','羽生善治 九段'])assert.equal(normalizeProPlayerName(name),'羽生善治');
 for(const name of ['吉池隆真 四段','吉池隆真四段','吉池 隆真 四段'])assert.equal(normalizeProPlayerName(name),'吉池隆真');
 assert.equal(normalizeProPlayerName('中　七海 女流三段'),'中七海');
 assert.equal(normalizeProPlayerName('清水市代 女流七段'),'清水市代');
 for(const name of ['Sato','Kobayashi','Hiroshi Kobayashi','Hiroshi Kobayshi','Unknown Player','Fujii'])assert.equal(normalizeProPlayerName(name),name);
});
test('event spellings converge while round numbers, stages and unknown information remain',()=>{
 for(const event of ['14. Ryu-O Sen','14th Ryuo Match','14th RyuO-sen'])assert.match(normalizeProEvent(event),/^第14期竜王戦/);
 assert.equal(normalizeProEvent('10th, Ryu-o Ranking Tournament, Group 1, Semifinal'),'第10期竜王戦 ランキング戦 1組 準決勝');
 assert.equal(normalizeProEvent("56th Jun'i-sen, B1 Group"),'第56期順位戦 B級1組');
 assert.equal(normalizeProEvent('Unidentified Event'),'Unidentified Event');
 assert.equal(normalizeProEvent('4th file rook collection'),'4th file rook collection');
});
test('list and KIF names agree, moves and raw input are preserved, English search reaches both databases',()=>{
 const row=importGsdb('[Name "Fixture"]\n[Sente "Habu Yoshiharu"]\n[Gote "Fujii Takeshi"]\n[Proam "Professional"]\n[Event "14. Ryu-O Sen"]\nP7g-7f P3c-3d').games[0];
 const before=JSON.stringify(row), normalized=normalizeProKifu(row);
 assert.equal(JSON.stringify(row),before);assert.equal(normalized.blackName,'羽生善治');assert.equal(normalized.whiteName,'藤井猛');
 const oldRecord=importKIF(row.text), newRecord=importKIF(normalized.text);assert(!(newRecord instanceof Error));assert.deepEqual(newRecord.moves.map(node=>node.move),oldRecord.moves.map(node=>node.move));
 assert.equal(newRecord.metadata.getStandardMetadata(RecordMetadataKey.BLACK_NAME),normalized.blackName);
 const modern=normalizeProKifu({...row,blackName:'羽生善治 九段',whiteName:'藤井　猛 九段',event:'第39期竜王戦'});
 for(const query of ['Habu','羽生 善治','Ｆｕｊｉｉ'])assert(proKifuSearchKey(modern.searchText).includes(proKifuSearchKey(query)));
 assert.equal(normalizeProKifu(normalized).text,normalized.text);
});


test('fills the match date and historical ranks for the 10th Ryuo group 6 final', () => {
  const source = normalizeProKoushuSource({
    id: 'gsdb:eab52ab4d8214c4e54264766884d64dad6258a047ddae7b71d769442b2244967',
    date: '',
    blackName: 'Hirotaka Nozuki',
    whiteName: 'Masakazu Kondo',
    event: '10th, Ryu-o Ranking Tournament, Group 6, Final',
  });
  assert.deepEqual(
    [source.date, source.blackName, source.blackRank, source.whiteName, source.whiteRank],
    ['1997-05-30', '野月浩貴', '四段', '近藤正和', '四段'],
  );
});

test('historical sources supplement the player and rank within a single game', () => {
  const game = normalizeProKoushuSource({
    id: 'gsdb:5139affe392888228e292ff1c4617a68e790a033cecaffea6d5928c91d4a6711',
    date: '1997-01-01',
    blackName: 'Kobayashi',
    whiteName: 'Urano',
  });
  assert.equal(game.blackName, '小林健二');
  assert.equal(game.blackRank, '八段');
  assert.equal(normalizeProPlayerName('Kobayashi'), 'Kobayashi');
});

test('keeps explicit ranks and reads the historical women’s ranks and grades', () => {
  const game = normalizeProKoushuSource({
    date: '2026-11-30',
    blackName: '山根ことみ',
    whiteName: '清水市代 女流１級',
  });
  assert.deepEqual([game.blackRank, game.whiteName, game.whiteRank], ['女流三段', '清水市代', '女流一級']);
});
