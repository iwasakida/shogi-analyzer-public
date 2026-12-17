export const NORMAL_KIFU_STATE_KEY = "shogi-normal-kifu-state-v1";

export function shouldPersistNormalKifuState({ restored, mode, investigation }) {
  return restored === true && mode === "normal" && investigation !== true;
}

const compactPosition = (value) => {
  if (!value || typeof value.sfen !== "string" || typeof value.move !== "string") return null;
  return { sfen: value.sfen, move: value.move,
    ...(typeof value.moveUsi === "string" ? { moveUsi: value.moveUsi } : {}),
    ...(typeof value.last === "string" ? { last: value.last } : {}) };
};

export function parseNormalKifuState(raw) {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const value = JSON.parse(raw);
    if (value?.version !== 1 || typeof value.text !== "string" || !Array.isArray(value.mainline) || !Array.isArray(value.positions)) return null;
    const mainline = value.mainline.map(compactPosition), positions = value.positions.map(compactPosition);
    const index = Number(value.index);
    if (!mainline.length || mainline.some((item) => !item) || !positions.length || positions.some((item) => !item) || !Number.isInteger(index) || index < 0 || index >= positions.length) return null;
    return { version: 1, text: value.text, mainline, positions, index, isVariation: value.isVariation === true,
      blackName: typeof value.blackName === "string" ? value.blackName : undefined,
      whiteName: typeof value.whiteName === "string" ? value.whiteName : undefined };
  } catch { return null; }
}
