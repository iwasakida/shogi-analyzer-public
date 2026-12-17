"use client";
// @ts-expect-error Shared existing ESM helper.
import { splitPlayerNames } from "../lib/next-move.mjs";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { recoverKifuPrefix, snapshotFromSFEN } from "../lib/analyze-kifu";
import { kifuStartPosition } from "../lib/kifu-start-position";
import { PositionPreview } from "./PositionPreview";
import { OPENING_TAG_CATEGORY } from "../lib/classify-opening";
type Game = { id:string; side:"black"|"white"|null; result:"win"|"loss"|"draw"|"unknown"; strategy:string; tags?:string[]; savedAt:number; text?:string; positions?:{sfen:string}[]; blackName?:string; whiteName?:string; exclusionReasons?:string[] };
type TagSortKey="games"|"wins"|"losses"|"rate";
const TAG_SORT_LABELS:Record<TagSortKey,string>={games:"対局",wins:"勝",losses:"敗",rate:"勝率"};
/** 戦法・囲い別の行を並べ替える。勝率が出ない行（勝ちも負けもない）は、どちらの向きでも最後に置く */
function sortTagGroups<T extends {games:Game[]}>(rows:T[],sort:{key:TagSortKey;dir:"desc"|"asc"}|null){
 if(!sort)return rows;
 const value=(row:T)=>{const stats=matchReportStats(row.games);return sort.key==="games"?row.games.length:sort.key==="wins"?stats.wins:sort.key==="losses"?stats.losses:stats.rate;};
 return rows.map((row,index)=>({row,index,value:value(row)})).sort((a,b)=>{
  if(a.value===null||b.value===null)return a.value===null&&b.value===null?a.index-b.index:a.value===null?1:-1;
  return (sort.dir==="desc"?b.value-a.value:a.value-b.value)||a.index-b.index;
 }).map(item=>item.row);
}
export const matchReportStats=(games:Game[])=>{
 const wins=games.filter(game=>game.result==="win").length, losses=games.filter(game=>game.result==="loss").length;
 return {wins,losses,draws:games.filter(game=>game.result==="draw").length,unknown:games.filter(game=>game.result==="unknown").length,rate:wins+losses ? wins/(wins+losses)*100 : null};
};
export const matchReportGroups=(games:Game[])=>{
 const opponent=(game:Game)=>{
  const tags=[...game.strategy.split("・"),...(game.tags ?? [])].map(tag=>tag.trim());
  const staticRook=tags.includes("居飛車");
  const rangingRook=tags.some(tag=>["振り飛車","中飛車","四間飛車","三間飛車","向かい飛車","その他の振り飛車"].includes(tag));
  return staticRook===rangingRook ? null : staticRook ? "居飛車" : "振り飛車";
 };
 return (["居飛車","振り飛車"] as const).flatMap(style=>([["black","先手"],["white","後手"]] as const).map(([side,label])=>({name:`対${style} · ${label}`,games:games.filter(game=>game.side===side&&opponent(game)===style)})));
};
/** 相手の戦法・囲い・変則戦法のタグごとの成績。居飛車／振り飛車の4区分より細かく、対策を考える形を探すために使う */
export const matchReportTagGroups=(games:Game[])=>{
 const byTag=new Map<string,Game[]>();
 for(const game of games) for(const tag of Array.from(new Set((game.tags ?? game.strategy.split("・")).map(tag=>tag.trim()).filter(tag=>tag&&!["居飛車","振り飛車","不明"].includes(tag))))) byTag.set(tag,[...(byTag.get(tag) ?? []),game]);
 return Array.from(byTag).map(([tag,list])=>({tag,name:`#${tag}`,category:OPENING_TAG_CATEGORY[tag] ?? "その他",games:list})).sort((a,b)=>b.games.length-a.games.length||a.tag.localeCompare(b.tag,"ja"));
};
export const matchReportExcluded=(games:Game[])=>{
 const classified=new Set(matchReportGroups(games).flatMap(group=>group.games.map(game=>game.id)));
 return games.flatMap(game=>{
  const reasons=!game.side ? ["本人を特定できない"] : [...(!classified.has(game.id) ? ["相手の戦型が不明"] : []), ...(game.result === "draw" ? ["引き分け（勝率から除外）"] : game.result === "unknown" ? ["結果不明（勝率から除外）"] : [])];
  return reasons.length ? [{...game,exclusionReasons:reasons}] : [];
 });
};
export const matchReportPreviewIndex=kifuStartPosition;
export function ReportGameCard({game,onOpen,onEdit}:{game:Game;onEdit?:(id:string)=>void;onOpen:(id:string,index:number)=>void}) {
 const preview=useMemo(()=>{
  try {
   const positions=game.positions?.length ? game.positions : recoverKifuPrefix(game.text || "");
   const index=matchReportPreviewIndex(positions);
   return {index,position:snapshotFromSFEN(positions[index].sfen)};
  } catch { return null; }
 },[game.positions,game.text]);
 const result={win:"勝ち",loss:"負け",draw:"引き分け",unknown:"結果不明"}[game.result];
 return <article className="report-game-card"><button type="button" className="report-game-card-open" onClick={()=>onOpen(game.id,preview?.index ?? 0)}>
  <strong>{game.blackName || "先手"} 対 {game.whiteName || "後手"}</strong>
  <span className="report-game-meta">{game.side ? result : "本人未特定"} · {new Date(game.savedAt).toLocaleDateString("ja-JP")}</span>
  {game.exclusionReasons&&<span className="report-exclusion-reasons">{game.exclusionReasons.join(" · ")}</span>}
  <span className="history-strategy-tags report-game-tags" aria-label="相手の戦型">{Array.from(new Set(game.tags ?? game.strategy.split("・").filter(Boolean))).map(tag=><em className="history-strategy-tag" key={tag}>#{tag}</em>)}</span>
  {preview ? <div className="report-game-preview"><span className="report-game-view"><span>{game.side === "white" ? "後手視点 · 反転" : "先手視点"}</span></span><PositionPreview position={preview.position} flipped={game.side==="white"} blackName={game.blackName} whiteName={game.whiteName} label={`${preview.index}手目・${game.side === "white" ? "後手視点（反転）" : "先手視点"}の盤面プレビュー`} /></div> : <span className="report-game-preview report-preview-unavailable">プレビューを表示できません</span>}
 </button><div className="report-game-actions"><button type="button" className="report-game-open" onClick={()=>onOpen(game.id,preview?.index ?? 0)} aria-label={`${preview ? `${preview.index}手目から` : "棋譜を"}自由検討で開く`}>{preview ? `${preview.index}手目から検討` : "自由検討で開く"} ↗</button>{onEdit&&<button type="button" className="report-game-edit" onClick={()=>onEdit(game.id)} aria-label={`${game.blackName || "先手"} 対 ${game.whiteName || "後手"}の棋譜を編集`}>棋譜編集</button>}</div></article>;
}
export type MatchReportView = { period:string; selectedGroup:string|null };
export function MatchReport({games,playerName,onOpenGame,onEditGame,view,onViewChange}:{view:MatchReportView;onViewChange:(view:MatchReportView)=>void;games:Game[];onEditGame?:(id:string)=>void;playerName:string;onOpenGame:(id:string,index:number)=>void}) {
 const {period,selectedGroup}=view;
 const setSelectedGroup=(selectedGroup:string|null)=>onViewChange({...view,selectedGroup});
 const listHeading=useRef<HTMLHeadingElement>(null);
 const previousGroup=useRef(selectedGroup);
 useEffect(()=>{if(selectedGroup!==previousGroup.current&&selectedGroup){listHeading.current?.focus({preventScroll:true});listHeading.current?.scrollIntoView({block:"start",behavior:"smooth"});}previousGroup.current=selectedGroup;},[selectedGroup]);
 const inPeriod=games.filter(game=>period==="all" || Date.now()-game.savedAt<=Number(period)*86400000);
 const filtered=inPeriod.filter(game=>game.side);
 const unmatched=inPeriod.length-filtered.length;
 const excluded=matchReportExcluded(inPeriod);
 const overall=matchReportStats(filtered), groups=matchReportGroups(filtered);
 // 戦法・囲い別の表は、対局・勝・敗・勝率で並べ替えられる（2026-11-28 ユーザー依頼）。同じ値は元の順（対局の多い順）のまま
 const [tagSort,setTagSort]=useState<{key:TagSortKey;dir:"desc"|"asc"}|null>(null);
 const tagGroups=sortTagGroups(matchReportTagGroups(filtered),tagSort);
 const toggleTagSort=(key:TagSortKey)=>setTagSort(old=>old?.key===key?{key,dir:old.dir==="desc"?"asc":"desc"}:{key,dir:"desc"});
 const ariaSort=(key:TagSortKey)=>tagSort?.key===key?(tagSort.dir==="desc"?"descending":"ascending"):undefined;
 const sortButton=(key:TagSortKey)=><button type="button" className={`report-sort-button ${tagSort?.key===key?"active":""}`} aria-pressed={tagSort?.key===key} onClick={()=>toggleTagSort(key)}>{TAG_SORT_LABELS[key]}<span aria-hidden="true">{tagSort?.key===key?(tagSort.dir==="desc"?"▼":"▲"):"↕"}</span><span className="visually-hidden">{tagSort?.key===key?(tagSort.dir==="desc"?"（多い順）":"（少ない順）"):"で並べ替え"}</span></button>;
 const selected=selectedGroup === "excluded" ? {name:"除外された棋譜",games:excluded} : groups.find(group=>group.name===selectedGroup) ?? tagGroups.find(group=>group.name===selectedGroup);
 const unclassified=filtered.length-groups.reduce((sum,group)=>sum+group.games.length,0);
 const rate=(value:number|null)=>value===null ? "—" : `${value.toFixed(1)}%`;
 return <section id="settings-tabpanel-report" role="tabpanel" aria-label="対戦レポート" className="match-report">
  <header><div><h3>{splitPlayerNames(playerName)[0]?`${splitPlayerNames(playerName)[0]}さんの対戦レポート`:"対戦レポート"}</h3><p>棋譜履歴から、相手の戦型と先後の成績を振り返る。</p></div><label className="report-period">読み込み期間 <select value={period} onChange={event=>{onViewChange({period:event.target.value,selectedGroup:null});}}><option value="all">全期間</option><option value="30">直近30日</option><option value="90">直近90日</option><option value="365">直近1年</option></select></label></header>
  <div className="match-report-summary"><article><span>対局数</span><strong>{filtered.length}<small>局</small></strong></article><article><span>勝率</span><strong>{rate(overall.rate)}</strong><small>{overall.wins}勝 · {overall.losses}敗</small></article>{([['black','先手'],['white','後手']] as const).map(([side,label])=>{const group=matchReportStats(filtered.filter(game=>game.side===side));return <article key={side}><span>{label}勝率</span><strong>{rate(group.rate)}</strong><small>{group.wins}勝 · {group.losses}敗</small></article>;})}</div>
  <div className="match-report-heading"><h4><span>相手の戦型</span> <span>× 手番別の成績</span></h4></div>
  {filtered.length ? <div className="match-report-table"><table><thead><tr><th>戦型</th><th>対局</th><th>勝 / 敗</th><th>勝率</th><th>棋譜一覧</th></tr></thead><tbody>{groups.map(group=>{const result=matchReportStats(group.games);return <tr key={group.name}><th><span className="report-opponent">{group.name.split(" · ")[0]}</span><span className="report-group-divider"> · </span><span className="report-side">{group.name.split(" · ")[1]}</span></th><td><span className="report-cell-label">対局</span>{group.games.length}</td><td><span className="report-cell-label">勝 / 敗</span>{result.wins} / {result.losses}</td><td><span className="report-cell-label">勝率</span><span>{rate(result.rate)}</span><div className="match-rate-track"><i style={{width:`${result.rate ?? 0}%`}}/></div></td><td><button type="button" className="report-list-link" disabled={!group.games.length} aria-label={`${group.name}の棋譜一覧`} aria-expanded={selectedGroup===group.name} onClick={()=>setSelectedGroup(group.name)}>棋譜一覧 <span>↗</span></button></td></tr>;})}</tbody></table></div> : <p className="match-report-empty">集計対象がありません。棋譜を取り込み、共通設定の対局名を棋譜の名前に合わせてください。</p>}
  <div className="match-report-heading"><h4><span>相手の戦法・囲い</span> <span>別の成績</span></h4></div>
  {tagGroups.length ? <div className="match-report-table report-tag-table"><div className="report-sort-bar" role="group" aria-label="戦法・囲い別の成績の並べ替え"><span>並べ替え</span>{(["games","wins","losses","rate"] as const).map(key=><React.Fragment key={key}>{sortButton(key)}</React.Fragment>)}</div><table><thead><tr><th>戦法・囲い</th><th aria-sort={ariaSort("games")}>{sortButton("games")}</th><th aria-sort={ariaSort("wins")??ariaSort("losses")}>{sortButton("wins")} / {sortButton("losses")}</th><th aria-sort={ariaSort("rate")}>{sortButton("rate")}</th><th>棋譜一覧</th></tr></thead><tbody>{tagGroups.map(group=>{const result=matchReportStats(group.games);const weak=result.wins+result.losses>=3&&(result.rate ?? 100)<50;return <tr key={group.tag} className={weak?"report-tag-weak":undefined}><th><span className="report-opponent">#{group.tag}</span> <span className="report-tag-category">{group.category}</span>{weak&&<span className="report-tag-weak-label">苦手</span>}</th><td><span className="report-cell-label">対局</span>{group.games.length}</td><td><span className="report-cell-label">勝 / 敗</span>{result.wins} / {result.losses}</td><td><span className="report-cell-label">勝率</span><span>{rate(result.rate)}</span><div className="match-rate-track"><i style={{width:`${result.rate ?? 0}%`}}/></div></td><td><button type="button" className="report-list-link" aria-label={`${group.tag}の棋譜一覧`} aria-expanded={selectedGroup===group.name} onClick={()=>setSelectedGroup(group.name)}>棋譜一覧 <span>↗</span></button></td></tr>;})}</tbody></table></div> : null}
  <button type="button" className="report-excluded-link" disabled={!excluded.length} aria-expanded={selectedGroup==="excluded"} onClick={()=>setSelectedGroup("excluded")}>除外された棋譜を見る <span>{excluded.length}局 ↗</span></button>
  {selected&&<section className="report-games" aria-labelledby="report-games-title"><header><div><h4 id="report-games-title" ref={listHeading} tabIndex={-1}>{selectedGroup === "excluded" ? "除外された棋譜の一覧" : `${selected.name}の棋譜一覧`}</h4><span>{selected.games.length}局</span></div><button type="button" onClick={()=>{setSelectedGroup(null);}}>一覧を閉じる</button></header><div className="report-game-grid">{[...selected.games].sort((a,b)=>b.savedAt-a.savedAt).map(game=><ReportGameCard key={game.id} game={game} onOpen={onOpenGame} onEdit={onEditGame}/>)}</div></section>}
  <p className="settings-note">相手の戦型が不明な{unclassified}局は4区分から除外しています。勝率＝勝ち ÷（勝ち＋負け）。引き分け{overall.draws}局・結果不明{overall.unknown}局は勝率から除外しています。本人を特定できない履歴は{unmatched}局です。戦法・囲い別の表は、相手の棋譜に付いたタグごとに数えるため、1局が複数の行に入ります。3局以上で勝率が5割未満の形に「苦手」と表示します。期間は対局日ではなく棋譜の読み込み日を基準にします。保存済み履歴のみを集計します。</p>
 </section>;
}
