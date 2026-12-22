// Pretend phones for app.e2e.mjs: the real app in real browser windows, each with its own storage, on the Firebase emulators.
import { createServer } from "node:http";
import { readFile, cp, mkdtemp, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = fileURLToPath(new URL("../", import.meta.url));
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".woff2": "font/woff2", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const DEMO = { apiKey: "demo-key", projectId: "demo-tasbihoon", authDomain: "demo-tasbihoon.firebaseapp.com", appId: "demo" };
export const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Builds the app and the web version for the emulators and serves both. TEST_BUILDS=folder with www/ and web/ uses builds that are there already. */
export async function open() {
  let at = process.env.TEST_BUILDS, made = null;
  if (!at) {
    at = made = await mkdtemp(join(tmpdir(), "rahma-"));
    const env = Object.assign({}, process.env, { FIREBASE_WEB_CONFIG: JSON.stringify(DEMO), TR_EMULATOR: "1", TR_WEB_URL: "https://example.org/app/" });
    for (const [dir, more] of [["www", { TR_CLOUD: "1", TR_WEB: "" }], ["web", { TR_WEB: "1", TR_WEB_URL: "" }]]) {
      execFileSync(process.execPath, ["tools/build-www.mjs"], { cwd: root, env: Object.assign({}, env, more), stdio: "pipe" });
      await cp(join(root, dir), join(at, dir), { recursive: true });
    }
  }
  const serve = async dir => {
    const s = createServer(async (q, r) => {
      const path = decodeURIComponent(q.url.split("?")[0]), f = join(dir, normalize(path.endsWith("/") ? path + "index.html" : path));
      try { const b = await readFile(f); r.writeHead(200, { "content-type": TYPES[extname(f)] || "application/octet-stream" }); r.end(b); } catch (e) { r.writeHead(404); r.end(); }
    });
    await new Promise(r => s.listen(0, "127.0.0.1", r)); return s;
  };
  const app = await serve(join(at, "www")), web = await serve(join(at, "web")), url = s => `http://127.0.0.1:${s.address().port}/`;
  const own = "/opt/pw-browsers/chromium", browser = await chromium.launch(existsSync(own) ? { executablePath: own } : { channel: "chrome" });
  const errors = [];
  return {
    errors, app: url(app), web: url(web),
    phone: (name, opt = {}) => phone(browser, opt.at || url(app), name, opt, errors),
    async close() { await browser.close(); app.close(); web.close(); if (made) await rm(made, { recursive: true, force: true }); },
  };
}

/** What is kept online, read past the security rules (only the emulator allows that). */
export async function online(path) {
  const r = await fetch(`http://127.0.0.1:8080/v1/projects/demo-tasbihoon/databases/(default)/documents/${path}`, { headers: { authorization: "Bearer owner" } });
  if (r.status === 404) return null;
  const plain = v => { const [k, x] = Object.entries(v)[0]; return k === "mapValue" ? Object.fromEntries(Object.entries(x.fields || {}).map(([a, b]) => [a, plain(b)])) : k === "arrayValue" ? (x.values || []).map(plain) : k === "integerValue" ? +x : x; };
  const d = await r.json(); return d.documents ? d.documents.map(x => plain({ mapValue: x })) : plain({ mapValue: { fields: d.fields } });
}

async function phone(browser, start, name, opt, errors) {
  const { at, hash, ...ctxOpt } = opt;
  const ctx = await browser.newContext(Object.assign({ viewport: { width: 390, height: 844 } }, ctxOpt));
  await ctx.addInitScript(() => { window.__sent = []; Object.defineProperty(navigator, "share", { configurable: true, value: async d => { window.__sent.push(d.text || d.url || ""); } }); });
  const p = await ctx.newPage(); p.setDefaultTimeout(20000);
  p.on("pageerror", e => errors.push(name + ": " + e.message));
  const P = {
    name, page: p, ctx,
    async open(x = hash || "") { await p.goto(start + x); await p.waitForSelector("#app .screen *"); await sleep(300); },
    async reload() { await p.reload(); await p.waitForSelector("#app .screen *"); await sleep(400); },
    text: async () => (await p.locator("#app").innerText()).replace(/\u00a0/g, " "),
    async sees(what, ms = 20000) { return P.until(async () => (what instanceof RegExp ? what.test(await P.text()) : (await P.text()).includes(what)), ms, `"${what}" on the screen`, () => P.text()); },
    async until(fn, ms, what, show) { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch (e) { v = null; } if (v) return v; if (Date.now() > end) throw new Error(`${name}: waited ${ms / 1000} s for ${what}. Now: ${show ? String(await show()).replace(/\s+/g, " ").slice(0, 700) : v}`); await sleep(200); } },
    async act(a, arg) { await p.locator(`#app [data-act="${a}"]` + (arg != null ? `[data-arg="${arg}"]` : "")).first().click(); await sleep(120); },
    async tab(t) { for (let i = 0; i < 6 && await p.locator("#tabbar").isHidden(); i++) { await p.locator('#app [data-act="back"], #app [data-act="stop-save"]').first().click(); await sleep(150); } await P.act("tab", t); },
    async go(x) { await P.tab("home"); await p.locator('#app [data-act="go"][data-arg="settings"]').first().click(); await sleep(120); if (x === "account") await P.act("go", "account"); },
    /** the list on this phone, as it is saved */
    list: () => p.evaluate(() => { const s = JSON.parse(localStorage.getItem("tr_state") || "null"); return s ? s.s : { people: [] }; }),
    async person(n) { await sleep(450); return (await P.list()).people.find(x => x.en === n); },         // the app saves a moment after a change
    async has(want, ms = 45000) {                                       // { "Yusuf": 12, "Nani": null }: the total for each, null for not in the list
      const now = async () => { const l = (await P.list()).people; return Object.fromEntries(Object.keys(want).map(k => { const x = l.find(q => q.en === k); return [k, x ? x.total : null]; })); };
      return P.until(async () => JSON.stringify(await now()) === JSON.stringify(want), ms, JSON.stringify(want), async () => JSON.stringify((await P.list()).people.map(x => [x.en, x.total])));
    },
    async add(n, rel = "father") { await P.tab("loved"); await P.act("go", "add"); await p.fill("#a-name", n); await P.act("arel", rel); await P.act("save-add"); await P.has({ [n]: 0 }, 5000); },
    async see(n) { const x = await P.person(n); if (!x) throw new Error(`${name}: ${n} is not in the list`); await P.tab("loved"); await P.act("person", x.id); return x; },
    async tap(times) { for (let i = 0; i < times; i++) await p.locator("#tapzone").click({ position: { x: 60, y: 60 }, force: true }); },
    async count(n, times) { await P.see(n); await P.act("read-person"); await P.tap(times); await P.act("stop-save"); },
    async edit(n, to) { await P.see(n); await P.act("edit-person"); await p.fill("#a-name", to); await P.act("save-add"); },
    async remove(n) { await P.see(n); await P.act("edit-person"); await P.act("del-ask"); await P.act("del-person"); },
    async form(mode, who) { await P.go("account"); await p.waitForSelector("#ac-email"); await P.act("ac-mode", mode); if (mode === "up") await p.fill("#ac-name", who.name); await p.fill("#ac-email", who.email); await p.fill("#ac-pass", who.pass); await P.act("ac-go"); },
    async signUp(who) { await P.form("up", who); await p.waitForSelector(".acctme"); },
    async signIn(who) { await P.form("in", who); await p.waitForSelector(".acctme"); },
    async twice(a, arg) { await P.act(a, arg); await P.act(a, arg); },
    async offline(x) { await ctx.setOffline(x); },
    /** starts a family and shares the first loved one; gives the code */
    async family(n, share) { await P.tab("fam"); await p.fill("#fm-new", n); await P.act("fam-create"); await p.waitForSelector(".famcode"); if (share) await P.share(share); return P.code(); },
    async share(n) { const x = await P.person(n); await P.tab("fam"); await P.act("fam-share-open"); await P.act("fam-share", x.id); await sleep(300); },
    code: async () => (await p.locator(".famcode").innerText()).replace(/\D/g, ""),
    async join(code, as) { await P.tab("fam"); await P.act("fam-join-open"); await p.fill("#fj-code", code); if (as) await p.fill("#fj-name", as); },
    sent: () => p.evaluate(() => window.__sent),
  };
  await P.open(); if (!hash) await P.act("go", "home");
  return P;
}
/** The id of the account with this email. */
export async function uidFor(who) {
  const r = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/projects/demo-tasbihoon/accounts:lookup", { method: "POST", headers: { authorization: "Bearer owner", "content-type": "application/json" }, body: JSON.stringify({ email: [who.email] }) });
  return ((await r.json()).users || [{}])[0].localId;
}
let serial = 0;
export const someone = name => ({ name, email: `${name.toLowerCase()}-${Date.now().toString(36)}${++serial}@example.org`, pass: "a-long-password" });
