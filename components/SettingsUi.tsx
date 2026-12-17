"use client";
import {Children, cloneElement, isValidElement, useId, useRef, type KeyboardEvent, type ReactElement, type ReactNode} from "react";
import {HomeModeIcon} from "./HomeModeIcon";

/* マイページ（設定画面）の共通部品。
   タブ → パネル → グループ（カード）→ 行（項目名・説明・操作部品）の4段で、何が何に対応しているかを一目で分かるようにする。
   既存のテスト・スタイルが参照するクラス名（settings-tabs / setting-row / player-names-setting / settings-tabpanel-*）は維持している。 */

export type SettingsTabKey = "report" | "practice-report" | "strength" | "common" | "normal" | "research" | "tsume" | "admin";

type TabItem = {key: SettingsTabKey; label: string; adminOnly?: boolean};
type TabGroup = {id: string; label: string; tabs: ReadonlyArray<TabItem>};

const TAB_GROUPS: ReadonlyArray<TabGroup> = [
  {
    id: "data",
    label: "マイデータ（成績・棋力）",
    tabs: [
      {key: "report", label: "対戦レポート"},
      {key: "practice-report", label: "練習レポート"},
      {key: "strength", label: "あなたの棋力"},
    ],
  },
  {
    id: "settings",
    label: "設定",
    tabs: [
      {key: "common", label: "共通設定"},
      {key: "normal", label: "自由検討"},
      {key: "research", label: "研究"},
      {key: "tsume", label: "詰将棋", adminOnly: true},
      {key: "admin", label: "管理者設定", adminOnly: true},
    ],
  },
];

export function resolveSettingsTab(value: unknown, showAdmin: boolean): SettingsTabKey {
  return TAB_GROUPS.flatMap(group => group.tabs)
    .find(tab => tab.key === value && (!tab.adminOnly || showAdmin))?.key ?? "report";
}

const stroke = {fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round"} as const;

function TabIcon({tab}: {tab: SettingsTabKey}) {
  if (tab === "report") return <svg className="home-mode-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false" {...stroke}><path d="M3 20.5H21"/><path d="M6.5 20V12M12 20V4.5M17.5 20V9"/></svg>;
  if (tab === "practice-report") return <svg className="home-mode-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false" {...stroke}><path d="M4 4v16h16M7 15l4-5 4 2 5-7"/></svg>;
  if (tab === "strength") return <HomeModeIcon name="hexagon"/>;
  if (tab === "common") return <svg className="home-mode-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false" {...stroke}><path d="M4 7H9M15 7H20M4 17H11M17 17H20"/><circle cx="12" cy="7" r="2.5"/><circle cx="14" cy="17" r="2.5"/></svg>;
  if (tab === "normal") return <HomeModeIcon name="open-book"/>;
  if (tab === "research") return <HomeModeIcon name="network-right"/>;
  if (tab === "tsume") return <HomeModeIcon name="puzzle"/>;
  return <HomeModeIcon name="settings"/>;
}

/** 左（スマホでは上）のタブ。マイデータと設定に分けて並べ、矢印キーで移動できる。 */
export function SettingsTabs({value, onChange, showAdmin}: {value: SettingsTabKey; onChange: (key: SettingsTabKey) => void; showAdmin: boolean}) {
  const groups = TAB_GROUPS.map(group => ({...group, tabs: group.tabs.filter(tab => !tab.adminOnly || showAdmin)}));
  const tabs = groups.flatMap(group => group.tabs);
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const move = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : step ? (index + step + tabs.length) % tabs.length : -1;
    if (next < 0) return;
    event.preventDefault();
    onChange(tabs[next].key);
    refs.current[next]?.focus();
  };
  let tabOffset = 0;
  return <nav className="settings-tabs mp-tabs" role="tablist" aria-label="マイページの項目">
    {groups.map(group => {
      const startIndex = tabOffset;
      tabOffset += group.tabs.length;
      return <div key={group.id} className="mp-tab-group" role="group" aria-labelledby={`mp-tab-group-${group.id}`}>
        <span id={`mp-tab-group-${group.id}`} className="mp-tab-group-label">{group.label}</span>
        <div className="mp-tab-group-list">
          {group.tabs.map((tab, localIndex) => {
            const index = startIndex + localIndex;
            return <button key={tab.key} ref={element => {refs.current[index] = element;}} type="button" role="tab" id={`settings-tab-${tab.key}`} data-admin-only={tab.adminOnly ? "" : undefined} aria-selected={value === tab.key} aria-controls={`settings-tabpanel-${tab.key}`} tabIndex={value === tab.key ? 0 : -1} onKeyDown={event => move(event, index)} onClick={() => onChange(tab.key)}>
              <span className="mp-tab-icon" aria-hidden="true"><TabIcon tab={tab.key}/></span><span className="mp-tab-label">{tab.label}</span>
            </button>;
          })}
        </div>
      </div>;
    })}
  </nav>;
}

/** タブ1つぶんのパネル。見出しと一行説明を付ける。 */
export function SettingsPanel({id, label, description, children}: {id: Exclude<SettingsTabKey, "report" | "practice-report" | "strength">; label: string; description?: string; children: ReactNode}) {
  return <section id={`settings-tabpanel-${id}`} role="tabpanel" aria-label={label} className="mp-panel">
    <header className="mp-section-head"><h2>{label}</h2>{description && <p>{description}</p>}</header>
    {children}
  </section>;
}

/** 関連する設定をまとめるカード。 */
export function SettingsGroup({title, description, children}: {title: string; description?: string; children: ReactNode}) {
  const headingId = useId();
  return <div role="group" aria-labelledby={headingId} className="mp-group mp-card">
    <h3 id={headingId} className="mp-group-title">{title}</h3>
    {description && <p className="mp-group-desc">{description}</p>}
    {children}
  </div>;
}

type Controllable = ReactElement<{id?: string; "aria-describedby"?: string}>;

/** 1項目。左に項目名と説明、右に操作部品（選択・数値・ボタンなど）。子が無ければ説明だけの行になる。
    layout="stack" は文章入力など幅の広い部品用で、項目名・説明の下に部品を置く。 */
export function SettingRow({title, help, helpId, layout, className, children}: {title: string; help?: string; helpId?: string; layout?: "stack"; className?: string; children?: ReactNode}) {
  const uid = useId();
  const controlId = `${uid}-control`;
  const describedBy = helpId || `${uid}-help`;
  const control = Children.toArray(children)[0];
  const element = isValidElement(control) ? control as Controllable : null;
  const labelable = element && typeof element.type === "string" && ["select", "textarea", "input"].includes(element.type);
  const classes = ["setting-row", "mp-row", layout === "stack" ? "is-stack" : "", element ? "" : "is-info", className || ""].filter(Boolean).join(" ");
  return <div className={classes}>
    <div className="mp-row-text">
      {labelable ? <label className="mp-row-title" htmlFor={controlId}>{title}</label> : <strong className="mp-row-title">{title}</strong>}
      {help && <small className="mp-row-help" id={describedBy}>{help}</small>}
    </div>
    {element ? cloneElement(element, {...(labelable ? {id: controlId} : {}), ...(help ? {"aria-describedby": element.props["aria-describedby"] || describedBy} : {})}) : null}
  </div>;
}

/** オン／オフ。行のどこを押しても切り替わる。子には <input type="checkbox" …/> を渡す。 */
export function SettingSwitch({title, help, children}: {title: string; help?: string; children: ReactElement}) {
  const helpId = useId();
  const control = children as ReactElement<{checked?: boolean; role?: string; "aria-checked"?: boolean; "aria-describedby"?: string}>;
  const input = cloneElement(control, {role: "switch", "aria-checked": control.props.checked === true, ...(help ? {"aria-describedby": helpId} : {})});
  return <label className="setting-row mp-row is-switch">
    <span className="mp-row-text"><strong className="mp-row-title">{title}</strong>{help && <small className="mp-row-help" id={helpId}>{help}</small>}</span>
    {input}
  </label>;
}
