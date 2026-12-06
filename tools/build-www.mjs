// Builds www/ (the installed app) from prototype.html (the clickable prototype source).
// The app must work with no internet, so the fonts are copied into www/fonts and nothing is loaded from the web.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, rmSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const src = readFileSync(new URL("prototype.html", root), "utf8");

// ---- fonts: [npm package, CSS family, subsets, weights]
const FONTS = [
  ["plus-jakarta-sans", "Plus Jakarta Sans", ["latin", "latin-ext"], [400, 500, 600, 700, 800]],
  ["amiri", "Amiri", ["arabic", "latin"], [400, 700]],
  ["noto-naskh-arabic", "Noto Naskh Arabic", ["arabic", "latin"], [400, 600, 700]],
  ["noto-nastaliq-urdu", "Noto Nastaliq Urdu", ["arabic", "latin"], [400, 600]],
  ["share-tech-mono", "Share Tech Mono", ["latin"], [400]],
];
const www = new URL("www/", root), fontDir = new URL("www/fonts/", root);
rmSync(fontDir, { recursive: true, force: true });
mkdirSync(fontDir, { recursive: true });
let fontCss = "", fontBytes = 0, fontFiles = 0;
for (const [pkg, family, subsets, weights] of FONTS) {
  const dir = new URL(`node_modules/@fontsource/${pkg}/`, root);
  const ranges = JSON.parse(readFileSync(new URL("unicode.json", dir), "utf8"));
  copyFileSync(new URL("LICENSE", dir), new URL(`${pkg}-LICENSE.txt`, fontDir)); // SIL Open Font License: the licence travels with the font files
  for (const subset of subsets) {
    if (!ranges[subset]) throw new Error(`no unicode range for ${pkg} ${subset}`);
    for (const w of weights) {
      const file = `${pkg}-${subset}-${w}-normal.woff2`;
      copyFileSync(new URL(`files/${file}`, dir), new URL(file, fontDir)); // throws if the file is missing
      fontBytes += readFileSync(new URL(file, fontDir)).length; fontFiles++;
      fontCss += `@font-face{font-family:"${family}";font-style:normal;font-weight:${w};font-display:swap;src:url(fonts/${file}) format("woff2");unicode-range:${ranges[subset]}}\n`;
    }
  }
}

// ---- page
const cut = src.lastIndexOf("</style>") + "</style>".length;
let head = src.slice(0, cut);
const body = src.slice(cut);
// the prototype loads its fonts from Google; the app never does
const before = head.length;
head = head
  .replace(/<link rel="preconnect"[^>]*>\s*/g, "")
  .replace(/<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com[^>]*>\s*/g, "")
  .replace(/<title>[^<]*<\/title>\s*/, "")
  .replace(/<meta name="claude:[^>]*>\s*/g, "");
if (head.length === before) throw new Error("font links not found in prototype.html");
if (/https?:\/\/fonts\.(googleapis|gstatic)\.com/.test(head + body)) throw new Error("the app build still points at Google Fonts");

const version = (process.env.VERSION_NAME || "1.0").replace(/[^0-9A-Za-z.\-]/g, "");

// ---- version 2 (account, sync, family) only when TR_CLOUD is set; without it the build is the offline app, as before.
// The Firebase web config comes from FIREBASE_WEB_CONFIG (JSON) or firebase/web-config.json. Without one, the app says accounts are not switched on.
rmSync(new URL("cloud.js", www), { force: true });
let cloudHead = "";
if (process.env.TR_CLOUD) {
  const esbuild = await import("esbuild");
  await esbuild.build({
    entryPoints: [fileURLToPath(new URL("src/cloud-entry.mjs", root))], outfile: fileURLToPath(new URL("www/cloud.js", root)),
    bundle: true, format: "iife", minify: true, target: ["es2020"], legalComments: "eof", logLevel: "warning",
  });
  // Either JSON or the "const firebaseConfig = { apiKey: "...", ... };" block exactly as the Firebase console shows it.
  let fb = null;
  const cfgFile = new URL("firebase/web-config.json", root);
  const cfgText = process.env.FIREBASE_WEB_CONFIG || (existsSync(cfgFile) ? readFileSync(cfgFile, "utf8") : "");
  if (cfgText.trim()) {
    fb = {};
    for (const [, k, v] of cfgText.matchAll(/["']?\b(apiKey|authDomain|projectId|storageBucket|messagingSenderId|appId)["']?\s*:\s*["']([\w.:\-]+)["']/g)) fb[k] = v;
    if (!fb.apiKey || !fb.projectId || !fb.appId) throw new Error("the Firebase web config needs apiKey, projectId and appId");
  }
  const emu = process.env.TR_EMULATOR ? { auth: "http://127.0.0.1:9099", firestoreHost: "127.0.0.1", firestorePort: 8080 } : null;
  cloudHead = `<script>window.TR_CLOUD = true; window.TR_FIREBASE = ${JSON.stringify(fb)};${emu ? ` window.TR_EMULATOR = ${JSON.stringify(emu)};` : ""}</script>\n<script src="cloud.js"></script>\n`;
  console.log(`version 2 build: www/cloud.js written; Firebase ${fb ? "project " + fb.projectId : "not set up"}${emu ? ", emulators" : ""}`);
}
const html = `<!doctype html>
<html lang="en" class="appmode">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#0D3B34">
<title>Tasbihoon Rahma</title>
<script>window.TR_APP = true; window.TR_OFFLINE = true; window.TR_VERSION = "${version}"; window.TR_PRIVACY_URL = "https://amontahsin.github.io/tasbihoon-rahma/privacy.html";</script>
${cloudHead}<style>
${fontCss}</style>
${head}
</head>
<body>
${body}
</body>
</html>
`;
mkdirSync(www, { recursive: true });
writeFileSync(new URL("index.html", www), html);
console.log(`www/index.html written, ${html.length} bytes, version ${version}; ${fontFiles} font files, ${fontBytes} bytes`);
