"use client";
import { ProKifuLibrary } from "./ProKifuLibrary";

const linkGroups = [
  { title: "観る・調べる", sites: [
    { name: "週間対局予定", source: "日本将棋連盟", href: "https://www.shogi.or.jp/game/?tab=schedule", description: "プロ棋士の対局予定や中継情報を確認。" },
    { name: "将棋DB2", source: "棋譜データベース", href: "https://shogidb2.com/latest", description: "新着棋譜や棋士・戦型ごとの対局を探す。" },
  ] },
  { title: "学ぶ・解く", sites: [
    { name: "将棋の基礎知識", source: "日本将棋連盟", href: "https://www.shogi.or.jp/knowledge/", description: "駒の動かし方やルールをおさらい。" },
    { name: "まいにち詰将棋", source: "日本将棋連盟", href: "https://www.shogi.or.jp/tsume_shogi/", description: "詰将棋を解いて、読みの力を磨く。" },
    { name: "詰将棋メーカー", source: "詰将棋投稿サイト", href: "https://tsumeshogi.com/", description: "投稿された詰将棋を解き、自分の作品も作って公開できる。" },
    { name: "将棋タウン", source: "手筋・講座", href: "https://www.shogitown.com/guide.html", description: "囲いの詰め手筋など、実戦に役立つ教材を探す。" },
    { name: "詰将棋おもちゃ箱", source: "詰将棋作品", href: "https://www.ne.jp/asahi/tetsu/toybox/", description: "趣向詰や作品鑑賞など、詰将棋の奥深さを楽しむ。" },
    { name: "詰将棋用語集", source: "詰将棋の辞典", href: "https://tsume-springs.com/data/glossary.php", description: "詰将棋の解説で出会う専門用語や手筋を調べる。" },
  ] },
  { title: "指す・共有する", sites: [
    { name: "将棋アイオー（Shogi.io）", source: "棋譜共有", href: "https://shogi.io/", description: "一手ごとの解説を読み、自分の棋譜や研究を共有。" },
    { name: "ぴよ将棋w", source: "AI対局・解析", href: "https://www.studiok-i.net/psw/", description: "ブラウザーでAI対局や棋譜解析、実戦詰将棋を楽しむ。" },
    { name: "lishogi", source: "オンライン将棋", href: "https://lishogi.org/", description: "ブラウザーで対局・解析・研究に取り組む。" },
    { name: "81道場", source: "対局・感想戦", href: "https://81dojo.com/jp/", description: "相手や観戦者と盤面を動かして感想戦。研究会にも使える。" },
  ] },
  { title: "読む・深める", sites: [
    { name: "将棋コラム", source: "日本将棋連盟", href: "https://www.shogi.or.jp/news/?cat=column", description: "将棋にまつわる読み物を楽しむ。" },
    { name: "やねうら王 公式サイト", source: "将棋ソフト", href: "https://yaneuraou.yaneu.com/", description: "将棋AI・思考エンジンの情報をチェック。" },
  ] },
];

export function InformationHub({ hidden, onOpenKifu, page, setPage, query, setQuery, proPage, setProPage }: { hidden: boolean; onOpenKifu: (text: string, id: string) => void;page:"sites"|"pro";setPage:(page:"sites"|"pro")=>void;query:string;setQuery:(query:string)=>void;proPage:number;setProPage:(page:number)=>void }) {
  return <section className="information-hub ui-page" hidden={hidden} aria-label="盤外散歩">
    <header className="ui-page-heading"><h1>盤外散歩</h1></header>
    <nav className="information-tabs" aria-label="盤外散歩の項目">
      <button id="information-sites-button" type="button" aria-pressed={page === "sites"} aria-controls="information-sites" onClick={() => setPage("sites")}>おすすめサイト</button>
      <button id="information-pro-button" type="button" aria-pressed={page === "pro"} aria-controls="information-pro" onClick={() => setPage("pro")}>プロ棋士棋譜</button>
    </nav>
    <section id="information-sites" hidden={page !== "sites"} aria-labelledby="information-sites-button">
      <div className="information-groups">{linkGroups.map(group => <section key={group.title}>
        <h2>{group.title}</h2>
        <div className="information-links">{group.sites.map(site => <a key={site.href} href={site.href} target="_blank" rel="noopener noreferrer">
          <small>{site.source}</small><strong>{site.name}<span aria-hidden="true">↗</span></strong><p>{site.description}</p>
        </a>)}</div>
      </section>)}</div>
    </section>
    <section id="information-pro" hidden={page !== "pro"} aria-labelledby="information-pro-button"><ProKifuLibrary onOpen={onOpenKifu} query={query} setQuery={setQuery} page={proPage} setPage={setProPage} /></section>
  </section>;
}
