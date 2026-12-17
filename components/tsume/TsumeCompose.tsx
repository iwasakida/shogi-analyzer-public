"use client";
import { useEffect, useState } from "react";
import { accountFetch } from "../../lib/browser-account.mjs";
import { SettingSwitch } from "../SettingsUi";

// 未操作時の詰将棋の自動作成（管理者のみ）。品質条件を満たした作品は自動で出題される。
export function TsumeCompose() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void accountFetch("/api/tsume/compose-idle").then((response) => response.ok ? response.json() : Promise.reject())
      .then((state) => setEnabled(Boolean(state.enabled))).catch(() => setError("状態を取得できませんでした"));
  }, []);
  async function change(value: boolean) {
    try {
      setBusy(true);
      setError("");
      const response = await accountFetch("/api/tsume/compose-idle", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: value }) });
      if (!response.ok) throw new Error();
      setEnabled(Boolean((await response.json()).enabled));
    } catch { setError("保存できませんでした"); } finally { setBusy(false); }
  }
  return <>
    <SettingSwitch title="詰将棋の自動作成" help="Macが操作されていないときに作成・再検証し、品質条件を満たした作品だけを出題します"><input type="checkbox" aria-label="詰将棋の自動作成" checked={enabled === true} disabled={enabled === null || busy} onChange={(event) => void change(event.target.checked)} /></SettingSwitch>
    {error && <p role="alert" className="settings-note">{error}</p>}
  </>;
}
