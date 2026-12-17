import { PRO_KIFU_PLAYERS, PRO_KIFU_EVENTS } from './pro-kifu-name-master.mjs';
import kifuRankEvidence from '../data/pro-kifu-rank-evidence.json' with { type: 'json' };
// Each promotion history links to https://www.shogi.or.jp/player/{profile}.
import promotionHistory from '../data/pro-player-promotions.json' with { type: 'json' };

export const proKifuSearchKey = value => value.normalize('NFKC').replace(/\s/g,'').toLowerCase();
const nameKey = value => proKifuSearchKey(value).replace(/[,'’.-]/g,'');
const names = new Map(), aliases = new Map();
for (const [canonical, roman, ...extra] of PRO_KIFU_PLAYERS) {
  const parts = roman.split(' ');
  const values = [canonical, roman, parts.length === 2 ? parts[1] + ' ' + parts[0] : roman, ...extra];
  for (const value of values) {
    const key = nameKey(value);
    if (names.has(key) && names.get(key) !== canonical) throw Error('Ambiguous name master: ' + value);
    names.set(key, canonical);
  }
  aliases.set(canonical, values);
}
export function normalizeProPlayerName(value) {
  const clean = value.normalize('NFKC').trim();
  const roman = clean.replace(/^(?:(?:Challenger|Joryu Meijin|Joryu Oi|Joryu Osho|Kurashiki Toka|Ryuo|Oi|Osho|Oza|Kisei)\s+)+/i,'').replace(/\s+Joryu$/i,'');
  const mapped = names.get(nameKey(roman));
  if (mapped) return mapped;
  const withoutTitle = roman.replace(/(?:達人|[一二三四五六七八九十]+世(?:名人|竜王|棋聖|王位|王座|棋王|王将)?)$/, '');
  const mappedWithoutTitle = names.get(nameKey(withoutTitle));
  if (mappedWithoutTitle) return mappedWithoutTitle;
  if (!/[A-Za-z]/.test(clean)) return clean.replace(/\s/g,'').replace(/(?:女流)?(?:[一二三四五六七八九十初\d]+段|[一二三四五六七八九十\d]+冠|竜王|名人|王位|王座|叡王|棋王|王将|棋聖|白玲|清麗|女王)(?:・.*)?$/,'');
  return value;
}
export function normalizeProEvent(value = '') {
  let event = value.normalize('NFKC').trim();
  if (!/[A-Za-z]/.test(event)) return event.replace(/\s+/g,' ');
  if (!PRO_KIFU_EVENTS.some(([pattern])=>new RegExp(pattern.source,pattern.flags.replace('g','')).test(event))) return value;
  event = event.replace(/\b(\d+)(?:[ -]?(?:st|nd|rd|th|e)\b|\.)(?!\s+Preliminary\b)\s*,?\s*/gi,'第$1期');
  for (const [pattern, replacement] of PRO_KIFU_EVENTS) event = event.replace(pattern,replacement);
  return event.replace(/\b([ABC])([12])?[- ]?(?=順位戦|リーグ)/g,(_,group,number)=>group+'級'+(number?number+'組':'')+' ').replace(/\b([BC])([12])級/g,'$1級$2組').replace(/戦\s*戦/g,'戦').replace(/\s*[,，]\s*/g,' ').replace(/\s+/g,' ').trim();
}

// 棋譜に段位と対局日がない第47期王将戦一次予選の対局。対局記録と連盟の昇段履歴で確認済み。
// https://shougi.win/kisen/osho/1997/
// https://www.shogi.or.jp/player/hisashi_ogura
// https://www.shogi.or.jp/player/daisuke_nakagawa
const confirmedRanks = new Map([
  // 中井広恵の当時の段位。https://shogititle.nobody.jp/joryu_list.html
  ['gsdb:6adbde985c77da45056b2c330fded3e1bd7c9113d46d3b0da25a725502464c0e', { blackRank: '女流五段' }],
  ['gsdb:5855bb07d03859f61ef4f19e89d1ccb1051fce46df33ddcda787fc7ec0ea52f4', { blackRank: '五段', whiteRank: '六段' }],
]);
// https://www.ne.jp/asahi/yaston/shogi/juni/juni55.htm
// https://shogidata.info/result_condition/fukaurakouichi.html
const confirmedDates = new Map([
  // 第69期棋聖戦一次予選。https://shougi.win/kisen/kisei/1998/
  ['gsdb:6adbde985c77da45056b2c330fded3e1bd7c9113d46d3b0da25a725502464c0e', '1997-06-10'],
  // 第10期竜王戦6組決勝。https://shougi.win/kisen/ryuo/1997/
  ['gsdb:eab52ab4d8214c4e54264766884d64dad6258a047ddae7b71d769442b2244967', '1997-05-30'],
  ['gsdb:87b7766bec9e18f84912065c5b5a30fcd0e5364e4a833391fc4b5a383bef291a', '1996-09-17'],
]);

function rankOnDate(name, date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) return undefined;
  const parsed = new Date(date);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return undefined;
  return promotionHistory[name]?.promotions.findLast(([promoted]) => promoted <= date)?.[1];
}

function normalizeRankedPlayer(value, confirmedRank) {
  if (typeof value !== 'string') return { name: undefined, rank: undefined };
  const clean = value.normalize('NFKC');
  const rank = clean.match(/(女流)?([初一二三四五六七八九]|[1-9])(段|級)(?:\s*・.*)?\s*$/);
  if (!rank) return { name: normalizeProPlayerName(value), rank: confirmedRank };
  const numeral = ' 一二三四五六七八九'[Number(rank[2])] ?? rank[2];
  return { name: normalizeProPlayerName(clean.slice(0, rank.index)), rank: (rank[1] ?? '') + numeral + rank[3] };
}

export function normalizeProKoushuSource(source) {
  const ranks = confirmedRanks.get(source.id);
  const evidence = kifuRankEvidence[source.id];
  const date = source.date || confirmedDates.get(source.id);
  const black = normalizeRankedPlayer(evidence?.blackName ?? source.blackName, source.blackRank || ranks?.blackRank);
  const white = normalizeRankedPlayer(evidence?.whiteName ?? source.whiteName, source.whiteRank || ranks?.whiteRank);
  return {
    ...source,
    ...(date ? { date } : {}),
    blackName: black.name,
    whiteName: white.name,
    blackRank: black.rank || evidence?.blackRank || rankOnDate(black.name, date),
    whiteRank: white.rank || evidence?.whiteRank || rankOnDate(white.name, date),
    event: typeof source.event === 'string' ? normalizeProEvent(source.event) : source.event,
  };
}

export function normalizeProKifu(row) {
  const {blackName,whiteName,blackRank,whiteRank,date,event} = normalizeProKoushuSource(row);
  const headers = {'先手':blackName+(blackRank||''),'後手':whiteName+(whiteRank||''),'棋戦':event};
  const text = row.text.replace(/^(先手|後手|棋戦)([：:])[^\r\n]*/gm,(_,key,separator)=>key+separator+headers[key]);
  const searchText = [headers.先手,headers.後手,event,row.opening?.sides?.black?.tags?.join(' '),row.opening?.sides?.white?.tags?.join(' '),date,row.blackName,row.whiteName,row.event,...(aliases.get(blackName)||[]),...(aliases.get(whiteName)||[])].filter(Boolean).join(' ');
  // GSDB games are imported from the even-game starting position. Assume the side to move resigned if no result was recorded.
  const result = row.result || (row.source === 'GSDB' && Number.isSafeInteger(row.moves) && row.moves > 0
    ? (row.moves % 2 === 0 ? '0-1' : '1-0')
    : row.result);
  return {...row,blackName,whiteName,blackRank,whiteRank,date,event,text,searchText,result};
}
