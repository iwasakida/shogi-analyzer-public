import assert from "node:assert/strict";
import {test} from "node:test";
import {InitialPositionSFEN} from "tsshogi";
import {pcMatchHintMoves} from "../lib/pc-match-hint";

test("hints remove duplicate/illegal moves and shuffle the three engine candidates",()=>{
 const moves=["7g7f","2g2f","5g5f"];
 const hint=pcMatchHintMoves(InitialPositionSFEN.STANDARD,[...moves,"7g7f","bogus","7g7e"],()=>0);
 assert.notDeepEqual(hint,moves,"candidate ranks are hidden by shuffling");
 assert.deepEqual(new Set(hint),new Set(moves));
 assert.deepEqual(pcMatchHintMoves("invalid",moves),[]);
});
test("forced positions show only legal returned moves, including drops",()=>{
 assert.deepEqual(pcMatchHintMoves(InitialPositionSFEN.STANDARD,["7g7e","7g7f","7g7f"]),["7g7f"]);
 assert.deepEqual(pcMatchHintMoves("3lkl3/3p1p3/4G4/9/9/9/9/9/4K4 b R 1",["R*5b"]),["R*5b"]);
});
