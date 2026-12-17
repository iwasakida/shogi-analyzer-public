// Browser persistence is optional; quota/access errors must not stop the app.
import { accountStorage } from "./browser-account.mjs";
export function writeBrowserStorage(key: string, value: string): boolean {
  try {
    accountStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}
