import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CandidateArrows } from "../components/CandidateArrows";
const render = (moves: string[], focused: number | null = null) => renderToStaticMarkup(<CandidateArrows moves={moves} flipped={false} dropOrigin={null} focused={focused}/>);
test("endpoint badges are drawn last and overlapping destinations omit numbers", () => {
  for(const moves of [["2d2g", "2d2g+", "2d2i"],["5i2f", "2g2f", "4g5h"]]) {
  const html = render(moves);
  assert.doesNotMatch(html, />1\/2<\/text>|>1<\/text>|>2<\/text>/);
  assert.match(html, />3<\/text>/);
  }
});
test("focused candidate keeps its rank and shows only one arrow and badge", () => {
  const html = render(["2d2g", "2d2g+", "2d2i"], 1);
  assert.equal((html.match(/aria-label="AIの次善手"/g) || []).length, 1);
  assert.match(html, />2<\/text>/);
  assert.doesNotMatch(html, /AIの最善手|AIの第3候補|1\/2/);
});
test("only drops with an arrow from the hand omit the piece name", () => {
  const html = renderToStaticMarkup(<CandidateArrows moves={["P*2a", "S*3g", "S*2a"]} flipped={false} dropOrigin={[30,-20]} focused={null}/>);
  assert.doesNotMatch(html, /歩打/);
  assert.equal((html.match(/銀打/g) || []).length, 2);
  assert.match(html, /<path/);
  assert.doesNotMatch(html, />1\/3<\/text>/);
  const unavailableOrigin = render(["N*3c"]);
  assert.match(unavailableOrigin, /桂打/);
  const focused = renderToStaticMarkup(<CandidateArrows moves={["P*2a", "S*3g"]} flipped={true} dropOrigin={[30,-20]} focused={1}/>);
  assert.match(focused, /銀打/);
  assert.doesNotMatch(focused, /<path/);
});
test("unranked hints share one arrow style and reveal no ranks in labels or badges",()=>{
 const html=renderToStaticMarkup(<CandidateArrows moves={["7g7f","2g2f","S*3g"]} flipped={true} dropOrigin={null} dropOrigins={[null,null,[30,105]]} focused={null} unranked/>);
 assert.equal((html.match(/aria-label="ヒントの候補手"/g)||[]).length,3);
 assert.doesNotMatch(html,/最善手|次善手|第3候補|stroke-dasharray|>1<|>2<|>3</);
 assert.match(html,/銀打/);
});

test("hint drops without a measured hand origin never invent a board source", () => {
 const html=renderToStaticMarkup(<CandidateArrows moves={["P*5e"]} flipped={false} dropOrigin={null} focused={null} unranked/>);
 assert.doesNotMatch(html, /<path/);
 assert.match(html, /<circle/);
 assert.match(html, /歩打/);
});
