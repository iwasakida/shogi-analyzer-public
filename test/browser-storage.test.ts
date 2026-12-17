import test from "node:test";
import assert from "node:assert/strict";
import { writeBrowserStorage } from "../lib/browser-storage";
import { setBrowserAccount } from "../lib/browser-account.mjs";

test("容量超過でも例外を外へ出さず、既存の保存内容を壊さない", () => {
  const data = new Map([["kifu", "previous"]]);
  const original = globalThis.window;
  try {
    globalThis.window = { localStorage: { getItem(key: string) { return data.get(key) ?? null; }, setItem(key: string, value: string) {
      if (value === "large") throw new DOMException("Full", "QuotaExceededError");
      data.set(key, value);
    } } } as unknown as Window & typeof globalThis;
    setBrowserAccount("owner");
    assert.equal(writeBrowserStorage("kifu", "large"), false);
    assert.equal(data.get("kifu"), "previous");
    assert.equal(writeBrowserStorage("kifu", "next"), true);
    assert.equal(data.get("user:owner:kifu"), "next");
    Object.defineProperty(window, "localStorage", { get() { throw new DOMException("Blocked", "SecurityError"); } });
    assert.equal(writeBrowserStorage("kifu", "next"), false);
  } finally {
    setBrowserAccount(null);
    globalThis.window = original;
  }
});
