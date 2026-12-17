import Link from "next/link";

export default function NotFound() {
  return <main className="ui-page"><h1>ページが見つかりません</h1><p>お探しのページは存在しないか、移動した可能性があります。</p><Link href="/">ホームへ戻る</Link></main>;
}
