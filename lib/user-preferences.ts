// @ts-expect-error Shared existing ESM module.
import { playerSide, splitPlayerNames } from "./next-move.mjs";
export type UserPreferences = {
  playerName: string;
  savedKifuLabels: string;
  importOrientation: "player" | "keep" | "black" | "white";
  importPosition: "source" | "start" | "middle" | "last";
  showBestMove: boolean;
  researchExtendedMinutes: number;
};
export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  savedKifuLabels: "角換わり右玉\n雁木\n三間飛車vs右玉\n四間飛車VS右玉\n中飛車vs右玉\n向かい飛車vs右玉",
  playerName: "", importOrientation: "player", importPosition: "source",
  showBestMove: true, researchExtendedMinutes: 10,
};
export function parseUserPreferences(value: unknown): UserPreferences {
  const saved = value && typeof value === "object" ? value as Partial<UserPreferences> : {};
  return {
    savedKifuLabels: typeof saved.savedKifuLabels === "string" && saved.savedKifuLabels.trim() ? saved.savedKifuLabels.slice(0, 2100) : DEFAULT_USER_PREFERENCES.savedKifuLabels,
    playerName: splitPlayerNames(saved.playerName).slice(0,20).map((name:string)=>name.slice(0,100)).join("\n"),
    importOrientation: ["player", "keep", "black", "white"].includes(saved.importOrientation || "") ? saved.importOrientation! : "player",
    importPosition: ["source", "start", "middle", "last"].includes(saved.importPosition || "") ? saved.importPosition! : "source",
    showBestMove: saved.showBestMove !== false,
    researchExtendedMinutes: Number.isInteger(saved.researchExtendedMinutes) && saved.researchExtendedMinutes! >= 1 && saved.researchExtendedMinutes! <= 10 ? saved.researchExtendedMinutes! : 10,
  };
}
export function importedPositionIndex(length: number, choice: UserPreferences["importPosition"], sourceIndex: number): number {
  const last = Math.max(0, length - 1);
  return choice === "start" ? 0 : choice === "middle" ? Math.floor(last / 2) : choice === "last" ? last : Math.min(last, Math.max(0, sourceIndex));
}

export function importedBoardFlipped(position: {blackName?:string;whiteName?:string} | undefined, preferences: Pick<UserPreferences,"playerName"|"importOrientation">, current: boolean): boolean {
  if (preferences.importOrientation === "keep") return current;
  if (preferences.importOrientation === "black" || preferences.importOrientation === "white") return preferences.importOrientation === "white";
  const side = position && playerSide(position, preferences.playerName);
  return side === "white";
}
