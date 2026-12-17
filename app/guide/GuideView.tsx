import { GuideFigure } from "./GuideFigure";
import { faqs, inScreenSettings, pcQuickStart, pcSections, settingTables, spQuickStart, spSections, type Device, type SettingRow } from "./content";
import styles from "./guide.module.css";

const VERSIONS: { device: Device; label: string; href: string }[] = [
  { device: "pc", label: "PC版", href: "/guide/pc" },
  { device: "sp", label: "スマホ版", href: "/guide/sp" },
];

function SettingsTable({ rows, caption }: { rows: SettingRow[]; caption: string }) {
  return <div className={styles.tableWrap}>
    <table className={styles.table}>
      <caption className={styles.visuallyHidden}>{caption}</caption>
      <thead><tr><th scope="col">項目</th><th scope="col">選べる値</th><th scope="col">初期値</th><th scope="col">内容</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.name}>
        <th scope="row">{row.name}{row.pcOnly && <span className={styles.pcOnly}>PCの画面だけ</span>}</th>
        <td data-label="選べる値">{row.values}</td>
        <td data-label="初期値">{row.initial ?? "—"}</td>
        <td data-label="内容">{row.note}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}

/** 使い方ガイド。PC版とスマホ版で写真と説明を分け、設定一覧は共通にする。 */
export function GuideView({ device }: { device: Device }) {
  const sections = device === "pc" ? pcSections : spSections;
  const quickStart = device === "pc" ? pcQuickStart : spQuickStart;
  const deviceFaqs = faqs.filter(item => !item.device || item.device === device);
  const other = VERSIONS.find(version => version.device !== device)!;
  return <main className={styles.page}>
    <header className={styles.topbar}>
      <a href="/" className={styles.back}>← アプリに戻る</a>
      <nav className={styles.versionSwitch} aria-label="PC版とスマホ版の切り替え">
        {VERSIONS.map(version => <a key={version.device} href={version.href} aria-current={version.device === device ? "page" : undefined}>{version.label}</a>)}
      </nav>
    </header>

    <div className={styles.layout}>
      <nav className={styles.toc} aria-label="目次">
        <p>目次</p>
        <ol>
          <li><a href="#start">はじめに</a></li>
          {sections.map(section => <li key={section.id}><a href={`#${section.id}`}>{section.title}</a></li>)}
          <li><a href="#settings">設定一覧</a></li>
          <li><a href="#faq">困ったとき</a></li>
        </ol>
      </nav>

      <div className={styles.content}>
        <section className={styles.hero} id="start" aria-labelledby="guide-title">
          <p className={styles.eyebrow}>将棋解析アプリ KIFU</p>
          <h1 id="guide-title">使い方ガイド<span className={styles.version}>{device === "pc" ? "PC版" : "スマホ版"}</span></h1>
          <p className={styles.heroLead}>{device === "pc"
            ? "このアプリでは、棋譜をAIと振り返る、変化を研究ノートに残す、詰将棋や次の一手を解く、PCと指す、といったことができます。その使い方をPCのブラウザーで開いた画面で紹介します。写真の番号と説明の番号が対応しています。"
            : "このアプリでは、棋譜をAIと振り返る、変化を研究ノートに残す、詰将棋や次の一手を解く、PCと指す、といったことができます。その使い方をスマホで開いた画面で紹介します。写真の番号と説明の番号が対応しています。"}</p>
          <p className={styles.otherVersion}>{device === "pc" ? "スマホで使うときの画面は" : "PCで使うときの画面は"}<a href={other.href}>{other.label}</a>で紹介しています。</p>
          <ol className={styles.steps} aria-label="最初の3ステップ">
            {quickStart.map((step, index) => <li key={step.title}>
              <span className={styles.stepNumber} aria-hidden="true">{index + 1}</span>
              <strong>{step.title}</strong>
              <p>{step.body}</p>
            </li>)}
          </ol>
        </section>

        {sections.map(section => <section key={section.id} id={section.id} className={styles.section} aria-labelledby={`${section.id}-title`}>
          <header className={styles.sectionHead}>
            <h2 id={`${section.id}-title`}>{section.title}</h2>
            <p>{section.lead}</p>
          </header>
          {section.shots.map(shot => <GuideFigure key={shot.id} shot={shot} />)}
          {section.tips && <aside className={styles.tips} aria-label={`${section.title}のヒント`}>
            <strong>ヒント</strong>
            <ul>{section.tips.map(tip => <li key={tip}>{tip}</li>)}</ul>
          </aside>}
        </section>)}

        <section id="settings" className={styles.section} aria-labelledby="settings-title">
          <header className={styles.sectionHead}>
            <h2 id="settings-title">設定一覧</h2>
            <p>マイページで変えられる設定と、各画面で選ぶ設定をすべてまとめました。PCとスマホで共通です。初期値は何も変えていないときの値です。</p>
          </header>
          {settingTables.map(table => <div key={table.id} id={table.id} className={styles.settingGroup}>
            <h3>{table.title}{table.adminOnly && <span className={styles.badge}>管理者のみ</span>}</h3>
            <p className={styles.where}>{table.where}</p>
            <SettingsTable rows={table.rows} caption={`${table.title}の設定項目`} />
          </div>)}
          <div id="set-in-screen" className={styles.settingGroup}>
            <h3>各画面で選ぶ設定</h3>
            <p className={styles.where}>出題や対局を始める前に、それぞれの画面で選びます。</p>
            <SettingsTable rows={inScreenSettings} caption="各画面で選ぶ設定" />
          </div>
        </section>

        <section id="faq" className={styles.section} aria-labelledby="faq-title">
          <header className={styles.sectionHead}><h2 id="faq-title">困ったとき</h2></header>
          <dl className={styles.faq}>
            {deviceFaqs.map(item => <div key={item.q}><dt>{item.q}</dt><dd>{item.a}</dd></div>)}
          </dl>
        </section>

        <footer className={styles.footer}><a href="/">← アプリに戻る</a><a href="#start">ページの先頭へ ↑</a></footer>
      </div>
    </div>
  </main>;
}
