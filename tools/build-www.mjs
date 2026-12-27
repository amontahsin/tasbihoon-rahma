// Builds www/ (the installed app) from prototype.html (the clickable prototype source).
// The app must work with no internet, so the fonts are copied into www/fonts and nothing is loaded from the web.
// With TR_WEB=1 it builds web/ instead: version 2 as a page that opens from an invite link on any phone, with nothing to install.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { firebaseConfig } from "./web-config.mjs";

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
const WEB = !!process.env.TR_WEB, out = WEB ? "web/" : "www/";
const www = new URL(out, root), fontDir = new URL(out + "fonts/", root);
if (WEB) rmSync(www, { recursive: true, force: true });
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
const hash = (...parts) => { const h = createHash("sha256"); parts.forEach(x => h.update(x)); return h.digest("hex").slice(0, 10); };
let cloudHead = "", cloudTag = "", cloudFile = "cloud.js";
if (process.env.TR_CLOUD || WEB) {
  const esbuild = await import("esbuild");
  const built = await esbuild.build({
    entryPoints: [fileURLToPath(new URL("src/cloud-entry.mjs", root))], write: false,
    bundle: true, format: "iife", minify: true, target: ["es2020"], legalComments: "eof", logLevel: "warning",
  });
  if (WEB) cloudFile = `cloud-${hash(built.outputFiles[0].contents)}.js`;       // a new name for each version, so a browser never mixes an old one with a new page
  writeFileSync(new URL(cloudFile, www), built.outputFiles[0].contents);
  const fb = firebaseConfig();
  const emu = process.env.TR_EMULATOR ? { auth: "http://127.0.0.1:9099", firestoreHost: "127.0.0.1", firestorePort: 8080 } : null;
  // where invite links lead: only set this when the web version is really online; without it an invite holds only the code
  const link = WEB ? "" : (process.env.TR_WEB_URL || "").trim();
  if (link && !/^https:\/\/[\w.\-/]+\/$/.test(link)) throw new Error("TR_WEB_URL must be an https address that ends with /");
  cloudHead = `<script>window.TR_CLOUD = true; window.TR_FIREBASE = ${JSON.stringify(fb)};${emu ? ` window.TR_EMULATOR = ${JSON.stringify(emu)};` : ""}${WEB ? " window.TR_WEB = true;" : ""}${link ? ` window.TR_WEB_URL = ${JSON.stringify(link)};` : ""}</script>\n`;
  cloudTag = `<script src="${cloudFile}"></script>\n`;
  console.log(`version 2 build: ${out}${cloudFile} written; Firebase ${fb ? "project " + fb.projectId : "not set up"}${emu ? ", emulators" : ""}`);
}

// ---- the web version: icons, a manifest and a small service worker, so that it can sit on the Home Screen and opens without internet
const ABOUT = "Read dhikr and dua together for the loved ones who have passed away.";
const icons = ["icon-180.png", "icon-192.png", "icon-512.png"];
let webHead = "", splash = "";
if (WEB) {
  // on a slow connection the page takes a while: until the app draws its first screen, its name is there instead of an empty page
  splash = `<div id="boot"><style>#boot{position:fixed;inset:0;z-index:999;display:grid;place-content:center;justify-items:center;gap:18px;background:#F3F6F4;color:#0D3B34;font:700 22px system-ui,sans-serif}
#boot i{width:26px;height:26px;border-radius:50%;border:3px solid currentColor;border-right-color:transparent;animation:boot 1s linear infinite}@keyframes boot{to{transform:rotate(1turn)}}
@media(prefers-color-scheme:dark){#boot{background:#0C1416;color:#CFE6DF}}@media(prefers-reduced-motion:reduce){#boot i{animation-duration:6s}}</style>Tasbihoon Rahma<i></i></div>\n`;
  for (const f of icons) copyFileSync(new URL("resources/web/" + f, root), new URL(f, www));
  const icon = (size, purpose) => ({ src: `icon-${size}.png`, sizes: `${size}x${size}`, type: "image/png", purpose });
  writeFileSync(new URL("manifest.webmanifest", www), JSON.stringify({
    name: "Tasbihoon Rahma", short_name: "Rahma", description: ABOUT, start_url: "./", scope: "./", display: "standalone",
    background_color: "#F3F6F4", theme_color: "#F3F6F4", icons: [icon(192, "any"), icon(512, "any"), icon(512, "maskable")],
  }));
  // An iPhone gets no manifest: without one, its Home Screen icon keeps the whole address, and with it the invitation.
  // The picture in a WhatsApp preview needs a full address.
  const at = (process.env.TR_WEB_URL || "").trim();
  webHead = `<meta name="robots" content="noindex">
<meta name="description" content="${ABOUT}">
<meta property="og:title" content="Tasbihoon Rahma">
<meta property="og:description" content="${ABOUT}">
<meta property="og:type" content="website">
${at ? `<meta property="og:url" content="${at}">\n<meta property="og:image" content="${at}icon-512.png">\n` : ""}<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Rahma">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
<link rel="icon" type="image/png" href="icon-192.png">
<link rel="apple-touch-icon" href="icon-180.png">
<script>if (!/iPad|iPhone|iPod/.test(navigator.userAgent) && !(navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) document.head.insertAdjacentHTML("beforeend", '<link rel="manifest" href="manifest.webmanifest">');</script>
`;
}
// two pages: the store version keeps everything on the phone, and a build with accounts has more to explain
const privacy = "https://amontahsin.github.io/tasbihoon-rahma/" + (cloudHead ? "privacy-online.html" : "privacy.html");
const pageId = WEB ? hash(head, body, splash, webHead, cloudHead, cloudTag, version) : "";
const html = `<!doctype html>
<html lang="en" class="appmode${WEB ? " web" : ""}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
${WEB ? `<meta name="theme-color" content="#F3F6F4" media="(prefers-color-scheme: light)">\n<meta name="theme-color" content="#0C1416" media="(prefers-color-scheme: dark)">` : `<meta name="theme-color" content="#0D3B34">`}
<title>Tasbihoon Rahma</title>
<script>window.TR_APP = true; window.TR_OFFLINE = true; window.TR_VERSION = "${version}"; window.TR_PRIVACY_URL = "${privacy}";</script>
${WEB ? `<meta name="page-id" content="${pageId}">\n` : ""}${webHead}${cloudHead}${WEB ? "" : cloudTag}<style>
${fontCss}</style>
${head}
</head>
<body>
${WEB ? splash + cloudTag : ""}${body}
${WEB ? `<script>document.getElementById("boot").remove();</script>\n` : ""}</body>
</html>
`;
mkdirSync(www, { recursive: true });
writeFileSync(new URL("index.html", www), html);
if (WEB) {
  const core = [cloudFile, "manifest.webmanifest", ...icons], V = "tr-app-" + hash(html, ...core.map(f => readFileSync(new URL(f, www))));
  writeFileSync(new URL("sw.js", www), `// Made by tools/build-www.mjs. Keeps this version of the page on the phone, so that it opens without internet.
const V = "${V}", FONTS = "tr-app-fonts", CORE = ${JSON.stringify(["./", ...core])};
self.addEventListener("install", e => e.waitUntil(caches.open(V).then(async c => {
  await c.addAll(CORE.map(u => new Request(u, { cache: "reload" })));
  // just after an update a server may still answer with the page before: then the phone stays on its complete old version, and the browser tries again later
  if (!(await (await c.match("./")).text()).includes('content="${pageId}"')) { await caches.delete(V); throw new Error("the new page is not there yet"); }
  await self.skipWaiting();
})));
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("tr-app-") && k !== V && k !== FONTS).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const q = e.request; if (q.method !== "GET" || !q.url.startsWith(self.registration.scope)) return;          // what goes to Firebase is not touched
  if (q.mode === "navigate") return e.respondWith(caches.match("./", { cacheName: V }).then(r => r || fetch(q)));
  e.respondWith(caches.match(q).then(r => r || fetch(q).then(a => {
    if (a.ok && q.url.includes("/fonts/")) { const copy = a.clone(); e.waitUntil(caches.open(FONTS).then(c => c.put(q, copy))); }
    return a;
  })));
});
`);
}
console.log(`${out}index.html written, ${html.length} bytes, version ${version}; ${fontFiles} font files, ${fontBytes} bytes`);
