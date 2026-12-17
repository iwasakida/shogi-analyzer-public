"use client";
import {useEffect,useState} from 'react';
import {accountFetch} from '../lib/browser-account.mjs';
import {matchesSearchTerm, searchTerms} from "../lib/list-search";
import {nameWithRank} from '../lib/shogi-notation';

type Game={id:string;blackName:string;whiteName:string;blackRank?:string;whiteRank?:string;date:string;event:string;result:string;moves:number;searchText?:string;opening?:{sides:{black:{tags:string[]};white:{tags:string[]}}}};

const resultLabels = new Map([
  ['1-0', '先手勝ち'],
  ['0-1', '後手勝ち'],
  ['1/2-1/2', '引き分け'],
  ['Sennichite', '千日手'],
]);

const searchKey = (value: string) => value.normalize('NFKC').replace(/\s/g, '').toLowerCase();
const kanaRoman: Record<string, string> = {};
for (const [kana, roman] of Object.entries({
  あ:'a',い:'i',う:'u',え:'e',お:'o',か:'ka',き:'ki',く:'ku',け:'ke',こ:'ko',
  さ:'sa',し:'shi',す:'su',せ:'se',そ:'so',た:'ta',ち:'chi',つ:'tsu',て:'te',と:'to',
  な:'na',に:'ni',ぬ:'nu',ね:'ne',の:'no',は:'ha',ひ:'hi',ふ:'fu',へ:'he',ほ:'ho',
  ま:'ma',み:'mi',む:'mu',め:'me',も:'mo',や:'ya',ゆ:'yu',よ:'yo',
  ら:'ra',り:'ri',る:'ru',れ:'re',ろ:'ro',わ:'wa',を:'o',ん:'n',
  が:'ga',ぎ:'gi',ぐ:'gu',げ:'ge',ご:'go',ざ:'za',じ:'ji',ず:'zu',ぜ:'ze',ぞ:'zo',
  だ:'da',ぢ:'ji',づ:'zu',で:'de',ど:'do',ば:'ba',び:'bi',ぶ:'bu',べ:'be',ぼ:'bo',
  ぱ:'pa',ぴ:'pi',ぷ:'pu',ぺ:'pe',ぽ:'po',
})) kanaRoman[kana] = roman;
function readingKey(value: string) {
  const kana = value.normalize('NFKC').replace(/[ァ-ヶ]/g, char => String.fromCharCode(char.charCodeAt(0) - 96));
  return kana.replace(/([きしちにひみりぎじびぴ])([ゃゅょ])/g, (_, first: string, small: string) => {
    const base = kanaRoman[first].replace(/i$/, '');
    return base + ({ゃ:'ya',ゅ:'yu',ょ:'yo'} as Record<string,string>)[small].replace(/^y/, base.endsWith('sh') || base.endsWith('ch') || base.endsWith('j') ? '' : 'y');
  }).replace(/[ぁ-ゖ]/g, char => kanaRoman[char] || char).replace(/っ([a-z])/g, '$1$1').replace(/ー/g, '').replace(/[-\s]/g, '').replace(/ou/g, 'o').replace(/oo/g, 'o').toLowerCase();
}
const sides = ['black', 'white'] as const;
const unclassifiedTags = ['未分類'];
const visibleTags = (game: Game, side: typeof sides[number]) => game.opening?.sides[side].tags ?? unclassifiedTags;

function dateSearchKey(value: string) {
  if (/^\d{8}$/.test(value)) return value;
  const parts = /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})$/.exec(value);
  if (!parts) return null;
  const [, year, , month, day] = parts;
  return year + month.padStart(2, '0') + day.padStart(2, '0');
}

export function ProKifuLibrary({onOpen,query,setQuery,page,setPage}:{onOpen:(text:string,id:string)=>void;query:string;setQuery:(query:string)=>void;page:number;setPage:(page:number)=>void}){
  const [games,setGames]=useState<Game[]|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[opening,setOpening]=useState('');
  useEffect(()=>{const controller=new AbortController();void accountFetch('/api/pro-kifu',{signal:controller.signal}).then(async response=>{if(!response.ok)throw Error('プロ棋譜を取得できませんでした。');setGames(await response.json());}).catch(cause=>{if(cause.name!=='AbortError')setError(cause.message);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});return()=>controller.abort();},[]);
  const terms = searchTerms(query);
  const filtered = (games || []).filter(game => terms.every(term => {
    const monthDay = /^(\d{1,2})月(\d{1,2})日$/.exec(term);
    if (monthDay) return dateSearchKey(searchKey(game.date || ''))?.slice(4) === monthDay[1].padStart(2,'0') + monthDay[2].padStart(2,'0');
    const yearMonth = /^(\d{4})年(\d{1,2})月$/.exec(term);
    const dateKey = dateSearchKey(term) ?? (yearMonth ? yearMonth[1] + yearMonth[2].padStart(2, '0') : /^(\d{4})年$/.exec(term)?.[1]);
    if (dateKey) return dateSearchKey(searchKey(game.date || ''))?.startsWith(dateKey);
    if (/^[ぁ-ゖァ-ヶー]+$/.test(term) && readingKey(game.searchText || '').includes(readingKey(term))) return true;
    return matchesSearchTerm(term, game.searchText || [game.blackName, game.whiteName, game.event, game.date].join(' '),
      sides.flatMap(side => visibleTags(game, side)));
  }));
  const open=async(id:string)=>{setOpening(id);setError('');try{const response=await accountFetch('/api/pro-kifu?id='+encodeURIComponent(id));if(!response.ok)throw Error('棋譜を読み込めませんでした。');const game=await response.json();onOpen(game.text,id);}catch(cause){setError(cause instanceof Error?cause.message:'棋譜を読み込めませんでした。');}finally{setOpening('');}};
  return <section aria-labelledby="pro-kifu-heading" className="pro-kifu-library">
    <header><div className="pro-kifu-summary"><h2 id="pro-kifu-heading">プロ棋士棋譜</h2><p>{games!==null&&<>保存済み {games.length.toLocaleString()}局 · </>}棋士名・棋戦名は対応する日本語表記に統一しています</p><p><span>新しい棋譜は </span><a href="https://shogidb2.com/latest" target="_blank" rel="noopener noreferrer">将棋DB2の新着一覧 ↗</a><span> でご覧いただけます。</span></p></div><label>棋士・棋戦・タグ・日付で検索<input type="search" value={query} placeholder="吉池、四間飛車、穴熊、竜王戦 など" onChange={event=>{setQuery(event.target.value);setPage(0);}}/></label></header>
    {error&&<p role="alert">{error}</p>}
    {loading?<p role="status">棋譜を読み込み中…</p>:games===null?null:!filtered.length?<p>{games.length?'条件に合う棋譜がありません。':'プロ棋譜はまだ保存されていません。'}</p>:<>
      <div className="pro-kifu-list">{filtered.slice(page*50,(page+1)*50).map(game=><article key={game.id}>
        <div>
          <div className="pro-kifu-matchup">
            <strong>{nameWithRank(game.blackName,game.blackRank)} 対 {nameWithRank(game.whiteName,game.whiteRank)}</strong>
            <small className="pro-kifu-result">{resultLabels.get(game.result) ?? '結果不明'}</small>
          </div>
          <p>{game.date||'日付不明'} · {game.event||'棋戦不明'} · {game.moves}手</p>
          {sides.map(side=><div className="pro-kifu-tags" key={side}><small>{side==='black'?'先手':'後手'}</small>{visibleTags(game, side).map(tag=><em className="history-strategy-tag" key={tag}>#{tag}</em>)}</div>)}
        </div>
        <button type="button" disabled={Boolean(opening)} onClick={()=>void open(game.id)}>{opening===game.id?'読込中…':'棋譜を見る'}</button>
      </article>)}</div>
      <nav aria-label="プロ棋譜のページ"><button type="button" disabled={!page} onClick={()=>setPage(page-1)}>← 前へ</button><span>{page+1} / {Math.ceil(filtered.length/50)}ページ · {filtered.length}局</span><button type="button" disabled={(page+1)*50>=filtered.length} onClick={()=>setPage(page+1)}>次へ →</button></nav>
    </>}
  </section>;
}
