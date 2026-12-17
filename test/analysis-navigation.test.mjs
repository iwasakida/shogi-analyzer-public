import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

const source=readFileSync(new URL('../app/page.tsx',import.meta.url),'utf8');
function client() {
  const result={sfen:'same',candidates:[{multipv:1,pv:['7g7f']}]};
  let displayed=result;
  const requests=[];
  const scope={researchStartDraft:null,autoAnalysis:true,mode:'normal',status:{},
    positions:[{sfen:'same'},{sfen:'other'}],mainline:[{sfen:'same'},{sfen:'other'}],index:0,
    analysisSfenRef:{current:'same'},analysisRef:{current:result},analysisEnabledRef:{current:true},
    analysisContextRef:{current:{requestId:'active'}},analysisDurationRef:{current:60000},pendingAnalysisRequestRef:{current:null},
    markNormalStateTouched(){},setIndex(value){scope.index=value;},setPositions(value){scope.positions=value;},updateSelected(){},setIsVariation(value){scope.isVariation=value;},setError(){},
    setAnalysis(value){displayed=value;},setAnalysisSfen(){},stop(){},
    requestAnalysis(sfen){requests.push(sfen);scope.analysisSfenRef.current=sfen;scope.analysisRef.current={};displayed={};},
    startAnalysisAt(sfen){scope.requestAnalysis(sfen);},
  };
  const helper=source.slice(source.indexOf('  const analyzeChangedPosition ='),source.indexOf('  const researchAnalysisEnded ='));
  const navigation=source.slice(source.indexOf('  const go = (next:'),source.indexOf('  const commitMove ='));
  vm.runInNewContext(ts.transpileModule(`${helper}\n${navigation}\nglobalThis.navigate={go,goMainline,returnToMainline,analyzeChangedPosition};`,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,scope);
  return {scope,requests,result,displayed:()=>displayed};
}

for(const action of ['go','goMainline','returnToMainline']) {
  test(`${action}: selecting the current position keeps received candidates without restarting analysis`,()=>{
    const c=client();c.scope.navigate[action](0);
    assert.equal(c.displayed(),c.result);
    assert.equal(c.scope.analysisRef.current,c.result);
    assert.deepEqual(c.requests,[]);
  });
}
test('changing position requests its analysis',()=>{
  const c=client();c.scope.navigate.goMainline(1);
  assert.deepEqual(c.requests,['other']);
});

test('same SFEN at another research node requests results with the new node context',()=>{
  const c=client();c.scope.research={project:{id:'project'}};
  c.scope.analysisContextRef.current={researchId:'project',nodeId:'old'};
  c.scope.navigate.analyzeChangedPosition('same',{id:'new'});
  assert.deepEqual(c.requests,['same']);
});
test('reselecting the same research node preserves its candidates',()=>{
  const c=client();c.scope.research={project:{id:'project'}};
  c.scope.analysisContextRef.current={researchId:'project',nodeId:'same-node'};
  c.scope.navigate.analyzeChangedPosition('same',{id:'same-node'});
  assert.deepEqual(c.requests,[]);assert.equal(c.displayed(),c.result);
});

test('returning from a variation restores its branch point instead of the same ply in the mainline',()=>{
  const c=client();
  const mainline=Array.from({length:54},(_,i)=>({sfen:`main-${i}`}));
  c.scope.mainline=mainline;
  c.scope.positions=[...mainline.slice(0,27),{sfen:'edited-27'},{sfen:'edited-28'}];
  c.scope.index=28;c.scope.isVariation=true;
  c.scope.navigate.returnToMainline();
  assert.equal(c.scope.index,26);
  assert.equal(c.scope.positions,mainline);
  assert.equal(c.scope.isVariation,false);
  assert.deepEqual(c.requests,['main-26']);
});

test('a long variation and a nested edit still return to the first branch point',()=>{
  const c=client();
  c.scope.mainline=[{sfen:'same'},{sfen:'main-1'},{sfen:'main-2'}];
  c.scope.positions=[{sfen:'same'},{sfen:'branch-1'},{sfen:'nested-2'},{sfen:'nested-3'}];
  c.scope.index=3;
  c.scope.navigate.returnToMainline();
  assert.equal(c.scope.index,0);
  assert.deepEqual(c.requests,[]);
});

test('returning after stepping back into the shared prefix keeps the selected mainline position',()=>{
  const c=client();
  c.scope.mainline=[{sfen:'same'},{sfen:'shared-1'},{sfen:'main-2'}];
  c.scope.positions=[...c.scope.mainline.slice(0,2),{sfen:'branch-2'}];
  c.scope.index=1;
  c.scope.navigate.returnToMainline();
  assert.equal(c.scope.index,1);
  assert.deepEqual(c.requests,['shared-1']);
});
