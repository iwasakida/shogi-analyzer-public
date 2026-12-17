// 平手初期局面から先手が７六歩と指した局面。ホーム画面に添える見本。
const ranks = [
  "香桂銀金王金銀桂香",
  "・飛・・・・・角・",
  "歩".repeat(9),
  "・".repeat(9),
  "・".repeat(9),
  "・・歩・・・・・・",
  "歩歩・歩歩歩歩歩歩",
  "・角・・・・・飛・",
  "香桂銀金玉金銀桂香",
];

export function KifuHomeBoard() {
  return <figure className="kifu-home-board" aria-hidden="true">
    <div className="kifu-home-board-files">{"987654321".split("").map(file => <span key={file}>{file}</span>)}</div>
    <div className="kifu-home-board-grid">
      {ranks.flatMap((rank, row) => [...rank].map((piece, column) =>
        <span key={row * 9 + column} className="kifu-home-square" data-last={row === 5 && column === 2 ? true : undefined}>
          {piece !== "・" && <span className="kifu-home-piece" data-gote={row < 3 || undefined}>{piece}</span>}
        </span>
      ))}
    </div>
    <div className="kifu-home-board-ranks">{[..."一二三四五六七八九"].map(rank => <span key={rank}>{rank}</span>)}</div>
  </figure>;
}
