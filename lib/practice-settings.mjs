import { NORMAL_KIFU_STATE_KEY, parseNormalKifuState } from "./normal-kifu-state.mjs";
export const PLAYER_NAMES_KEY = "shogi-player-names-v1";
export const NEXT_STATUS_FILTER_KEYS = {
  normal: "shogi-next-move-status-filter",
  koushu: "shogi-next-move-koushu-status-filter",
  hisshi: "shogi-next-move-hisshi-status-filter",
};
const nextStatusFilterKeys = Object.values(NEXT_STATUS_FILTER_KEYS);
export const PRACTICE_SETTING_KEYS = [PLAYER_NAMES_KEY, NORMAL_KIFU_STATE_KEY, "shogi-pc-match-settings-v1", "shogi-endgame-dojo-settings-v1", ...nextStatusFilterKeys, "shogi-analyzer:tsume:mate-plies", "shogi-analyzer:tsume:progress-filter"];
export function legacyPlayerNames(settings) {
  try { const value = JSON.parse(settings["shogi-settings"] || "{}").userPreferences?.playerName; return typeof value === "string" && value.trim() && value.length <= 2019 ? value : undefined; } catch { return undefined; }
}
export const practiceSettingsOnly = settings => {
  const result = Object.fromEntries(Object.entries(settings).filter(([key]) => PRACTICE_SETTING_KEYS.includes(key) && (key !== NORMAL_KIFU_STATE_KEY || parseNormalKifuState(settings[key]))));
  if (result[PLAYER_NAMES_KEY] === undefined) { const names = legacyPlayerNames(settings); if (names !== undefined) result[PLAYER_NAMES_KEY] = names; }
  return result;
};
export function validatePracticeSettings(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("設定の形式が不正です。");
  for (const [key, raw] of Object.entries(value)) {
    if (!PRACTICE_SETTING_KEYS.includes(key) || typeof raw !== "string" || raw.length > (key === NORMAL_KIFU_STATE_KEY ? 1_000_000 : 4096)) throw new Error("保存できない設定です。");
    if (key === PLAYER_NAMES_KEY) {
      if (raw.length > 2019) throw new Error("対局名が長すぎます。");
    } else if (key === NORMAL_KIFU_STATE_KEY) {
      if (!parseNormalKifuState(raw)) throw new Error("選択中の棋譜の形式が不正です。");
    } else if (key.endsWith("settings-v1")) {
      const settings = JSON.parse(raw);
      if (!settings || typeof settings !== "object" || Array.isArray(settings) || ![1,2,3,5,10,30,60].includes(settings.seconds) || !["black","white"].includes(settings.playerSide) || !["initialSfen","customSfen"].every(name => typeof settings[name] === "string" && settings[name].length <= 1000)) throw new Error("対局設定が不正です。");
    } else if (key.endsWith("mate-plies")) {
      const plies = JSON.parse(raw);
      if (!Array.isArray(plies) || plies.length > 7 || !plies.every(ply => [1,3,5,7,9,11,13].includes(ply))) throw new Error("詰み手数が不正です。");
    } else if (!(nextStatusFilterKeys.includes(key) ? ["all","unanswered","incorrect","correct",...(key === NEXT_STATUS_FILTER_KEYS.normal ? ["pending"] : [])] : ["all","unattempted","wrong","correct"]).includes(raw)) throw new Error("挑戦状況が不正です。");
  }
  return value;
}
