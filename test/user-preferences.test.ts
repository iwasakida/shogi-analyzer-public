import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_USER_PREFERENCES, parseUserPreferences, importedPositionIndex, importedBoardFlipped } from '../lib/user-preferences';
// @ts-expect-error Shared existing ESM module.
import { playerSide } from '../lib/next-move.mjs';
test('旧設定と不正な設定は従来の動作を維持する', () => {
  assert.deepEqual(parseUserPreferences(undefined), DEFAULT_USER_PREFERENCES);
  assert.deepEqual(parseUserPreferences({playerName:' ', importOrientation:'bad', importPosition:'bad', researchExtendedMinutes:99}), DEFAULT_USER_PREFERENCES);
});
test('本人名と動作設定を保存・復元する', () => {
  const settings = {playerName:'花子', importOrientation:'keep', importPosition:'start', showBestMove:false, researchExtendedMinutes:3};
  assert.deepEqual(parseUserPreferences(settings), {...DEFAULT_USER_PREFERENCES, ...settings});
  assert.equal(playerSide({blackName:'太郎', whiteName:' 花子 '}, settings.playerName), 'white');
  assert.equal(playerSide({blackName:'OWNER'}, 'オーナー'), 'black');
  assert.equal(playerSide({blackName:'太郎'}, settings.playerName), null);
});
test('読込元の既定局面を保持し、指定時は開始・中間・最終に移動する', () => {
  assert.equal(importedPositionIndex(12,'source',5),5);
  assert.equal(importedPositionIndex(12,'source',11),11);
  assert.equal(importedPositionIndex(12,'start',11),0);
  assert.equal(importedPositionIndex(12,'middle',11),5);
  assert.equal(importedPositionIndex(12,'last',5),11);
  assert.equal(importedPositionIndex(1,'middle',0),0);
});

test('本人の複数名・先後と明示した向きの設定を、盤面とプレビューで共有する', () => {
  const preferences = {...DEFAULT_USER_PREFERENCES, playerName:'オーナー\nSampleWarsName\n棋譜用の名前'};
  assert.equal(importedBoardFlipped({blackName:'相手',whiteName:'棋譜用の名前'},preferences,false),true);
  assert.equal(importedBoardFlipped({blackName:'samplewarsname',whiteName:'相手'},preferences,true),false);
  assert.equal(importedBoardFlipped({blackName:'別人',whiteName:'相手'},preferences,true),false);
  assert.equal(importedBoardFlipped({blackName:'別人',whiteName:'相手'},preferences,false),false);
  assert.equal(importedBoardFlipped({whiteName:'オーナー'},{...preferences,playerName:''},true),false);
  assert.equal(importedBoardFlipped({whiteName:'オーナー'},{...preferences,playerName:''},false),false);
  for (const current of [false,true]) {
    const position={blackName:'相手',whiteName:'オーナー'};
    assert.equal(importedBoardFlipped(position,{...preferences,importOrientation:'keep'},current),current);
    assert.equal(importedBoardFlipped(position,{...preferences,importOrientation:'black'},current),false);
    assert.equal(importedBoardFlipped(position,{...preferences,importOrientation:'white'},current),true);
  }
});


test('新規と未設定は空欄、旧設定は維持し、複数名を復元する', () => {
  assert.equal(parseUserPreferences({}).playerName, '');
  assert.equal(parseUserPreferences({playerName:''}).playerName, '');
  assert.equal(parseUserPreferences({playerName:'既存名'}).playerName, '既存名');
  const names=parseUserPreferences({playerName:' SampleWarsName \n棋譜用の名前\n SAMPLEWARSNAME\n\n'}).playerName;
  assert.equal(names,'SampleWarsName\n棋譜用の名前');
  assert.equal(playerSide({blackName:'samplewarsname',whiteName:'相手'},names),'black');
  assert.equal(playerSide({blackName:'相手',whiteName:'棋譜用の名前'},names),'white');
  assert.equal(playerSide({blackName:'オーナー',whiteName:''},''),null);
  const limited=parseUserPreferences({playerName:Array.from({length:25},(_,i)=>String(i)+'x'.repeat(120)).join('\n')}).playerName.split('\n');
  assert.equal(limited.length,20);
  assert(limited.every(name=>name.length===100));
});
