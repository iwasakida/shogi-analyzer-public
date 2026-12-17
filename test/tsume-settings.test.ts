import test from "node:test";
import assert from "node:assert/strict";
import { normalizeTsumeSetting } from "../components/tsume/TsumeSettings";

test("詰将棋の設定は既定値・整数・各設定の上下限を守る",()=>{
  assert.equal(normalizeTsumeSetting("defenseSeconds",""),3);
  assert.equal(normalizeTsumeSetting("timeoutSec","bad"),20);
  assert.equal(normalizeTsumeSetting("problemLimit",Infinity),1000);
  assert.equal(normalizeTsumeSetting("defenseSeconds",0),1);
  assert.equal(normalizeTsumeSetting("defenseSeconds",70),60);
  assert.equal(normalizeTsumeSetting("defenseSeconds",2.7),3);
  assert.equal(normalizeTsumeSetting("timeoutSec",1),3);
  assert.equal(normalizeTsumeSetting("timeoutSec",100),60);
  assert.equal(normalizeTsumeSetting("problemLimit",0),1);
  assert.equal(normalizeTsumeSetting("problemLimit",20000),10000);
});
