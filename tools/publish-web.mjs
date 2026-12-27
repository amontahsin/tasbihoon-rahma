// Builds the web version and puts it, with its privacy pages, into the docs/ folder of a checkout of main, from where GitHub Pages serves it.
// It does not commit or push anything.   node tools/publish-web.mjs <folder with the checkout of main>
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { firebaseConfig } from "./web-config.mjs";

const root = fileURLToPath(new URL("../", import.meta.url)), main = process.argv[2] && resolve(process.argv[2]), URL_ = "https://amontahsin.github.io/tasbihoon-rahma/app/";
if (!main || !existsSync(join(main, "docs", "privacy.html"))) { console.error("Give the folder with the checkout of main."); process.exit(2); }
if (!firebaseConfig()) { console.error("No Firebase config yet: without it nobody could join."); process.exit(2); }
execFileSync(process.execPath, ["tools/build-www.mjs"], { cwd: root, stdio: "inherit", env: Object.assign({}, process.env, { TR_WEB: "1", TR_WEB_URL: URL_, TR_EMULATOR: "", VERSION_NAME: process.env.VERSION_NAME || "2.0.0" }) });

const app = join(main, "docs", "app");
mkdirSync(app, { recursive: true });
// a browser may still have the page that is there now for ten minutes: the file that it loads stays for one more version
const page = join(app, "index.html"), before = existsSync(page) ? (/cloud-\w+\.js/.exec(readFileSync(page, "utf8")) || [""])[0] : "";
for (const f of readdirSync(app)) if (f !== before) rmSync(join(app, f), { recursive: true });
cpSync(join(root, "web"), app, { recursive: true });
for (const f of ["privacy-online.html", "delete-account.html"]) cpSync(join(root, "docs", f), join(main, "docs", f));
writeFileSync(join(main, "docs", ".nojekyll"), "");
console.log(`docs/app is ready for ${URL_}${before && !existsSync(join(root, "web", before)) ? `; ${before} stays for one more version` : ""}`);
