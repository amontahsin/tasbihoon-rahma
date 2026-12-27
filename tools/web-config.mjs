// The Firebase web config: from FIREBASE_WEB_CONFIG, or from firebase/web-config.json.
// Either JSON or the "const firebaseConfig = { apiKey: "...", ... };" block exactly as the Firebase console shows it.
import { readFileSync, existsSync } from "node:fs";

const FILE = new URL("../firebase/web-config.json", import.meta.url);
/** null: there is no config yet */
export function firebaseConfig() {
  const text = process.env.FIREBASE_WEB_CONFIG || (existsSync(FILE) ? readFileSync(FILE, "utf8") : "");
  if (!text.trim()) return null;
  const fb = {};
  for (const [, k, v] of text.matchAll(/["']?\b(apiKey|authDomain|projectId|storageBucket|messagingSenderId|appId)["']?\s*:\s*["']([\w.:\-]+)["']/g)) fb[k] = v;
  if (!fb.apiKey || !fb.projectId || !fb.appId) throw new Error("the Firebase web config needs apiKey, projectId and appId");
  return fb;
}
