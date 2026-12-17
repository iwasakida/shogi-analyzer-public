import { useEffect, useState } from "react";
import { accountStorage } from "../lib/browser-account.mjs";
import { writeBrowserStorage } from "../lib/browser-storage";
import { NEXT_STATUS_FILTER_KEYS } from "../lib/practice-settings.mjs";

export const NEXT_STATUS_OPTIONS = [
  { value: "all", label: "すべて" },
  { value: "unanswered", label: "未挑戦" },
  { value: "incorrect", label: "不正解" },
  { value: "correct", label: "正解済み" },
  { value: "pending", label: "判定保留" },
] as const;

type StatusFilter = (typeof NEXT_STATUS_OPTIONS)[number]["value"];

function readFilter(key: string): StatusFilter | undefined {
  try {
    const saved = accountStorage.getItem(key);
    return NEXT_STATUS_OPTIONS.find(({ value }) => value === saved)?.value;
  } catch {
    return undefined;
  }
}

export function useNextStatusFilter(kind: keyof typeof NEXT_STATUS_FILTER_KEYS) {
  const key = NEXT_STATUS_FILTER_KEYS[kind];
  const [filter, setFilter] = useState<StatusFilter>(() => readFilter(key) ?? "all");

  useEffect(() => {
    const restore = () => {
      const saved = readFilter(key);
      if (saved !== undefined) setFilter(saved);
    };
    window.addEventListener("practice-settings-restored", restore);
    restore();
    return () => window.removeEventListener("practice-settings-restored", restore);
  }, [key]);

  function selectFilter(value: StatusFilter) {
    setFilter(value);
    writeBrowserStorage(key, value);
  }

  return [filter, selectFilter] as const;
}
