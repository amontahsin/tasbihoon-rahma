// Tasbihoon Rahma, version 2: the list as it is kept in an account.
// pack() takes what belongs in the account out of the app's state; unpack() puts it back.
// - Everything that belongs to one day or one Friday carries that date, so two phones whose dates differ
//   (another country, a few minutes around midnight) never wipe each other's numbers or save in circles.
// - What a phone works out for itself is left out: which family someone is shared with, and days since you started.
// - Nothing here touches the screen or the network, so all of it is tested in Node.

export const LIST_V = 2;                       // the format of the saved copy; a phone never writes over a newer one
export const DAYS_KEPT = 5, WEEKS_KEPT = 2, HIST_KEPT = 400;
/** Choices about reading: the same on all your phones. */
export const SETTINGS = ["todayCfg", "dz", "anniv", "duaCount", "ztarget", "pace", "ppm", "meaning", "readMode", "hijriAdj", "readPos"];
/** How one phone looks and sounds: put back on a new phone, but never pushed onto another phone in use. */
export const PREFS = ["lang", "night", "motion", "sound", "cstyle", "scale", "haptic"];

export const num = x => { const v = Math.floor(+x || 0); return v > 0 && v < 1e15 ? v : 0; };
export const isObj = x => !!x && typeof x === "object" && !Array.isArray(x);
const arr = x => (Array.isArray(x) ? x : []);
const copy = x => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The same text for the same content, whatever order the fields were written in. Empty fields do not count. */
export function canon(x) {
  if (Array.isArray(x)) return "[" + x.map(v => (v === undefined ? "null" : canon(v))).join(",") + "]";
  if (isObj(x)) return "{" + Object.keys(x).filter(k => x[k] !== undefined).sort().map(k => JSON.stringify(k) + ":" + canon(x[k])).join(",") + "}";
  return JSON.stringify(x === undefined ? null : x);
}
export const same = (a, b) => a === b || canon(a) === canon(b);

/** The newest labels of a { "2026-12-22": … } object. */
export function newest(o, keep) {
  const ks = Object.keys(o).filter(k => DAY.test(k)).sort(), out = {};
  for (const k of ks.slice(-keep)) out[k] = o[k];
  return out;
}
/* a loved one without the empty fields and without what each phone works out itself */
const DERIVED = new Set(["fam", "by", "recent"]);
function packPerson(p) {
  const o = {};
  for (const k of Object.keys(p)) { if (DERIVED.has(k) || p[k] == null || p[k] === "") continue; o[k] = copy(p[k]); }
  o.total = num(p.total); o.duas = num(p.duas);
  if (Array.isArray(o.priv)) { o.priv = o.priv.filter(v => v && v.id && v.text).map(v => ({ id: String(v.id), text: String(v.text) })); if (!o.priv.length) delete o.priv; } else delete o.priv;
  if (isObj(o.rem)) { for (const k of Object.keys(o.rem)) if (!o.rem[k]) delete o.rem[k]; if (!Object.keys(o.rem).length) delete o.rem; } else delete o.rem;
  return o;
}
function packDay(c, td) {
  const out = {}; for (const k of Object.keys(isObj(c) ? c : {})) if (num(c[k])) out[k] = num(c[k]);
  const d = {}; if (Object.keys(out).length) d.c = out; if (num(td)) d.td = num(td);
  return Object.keys(d).length ? d : null;
}
function packWeek(w) {
  const d = {}, done = [...new Set(arr(w.done).filter(x => typeof x === "string"))].sort();
  if (num(w.n)) d.n = num(w.n); if (done.length) d.done = done; if (w.hid) d.hid = true;
  return Object.keys(d).length ? d : null;
}
/** Today's number in My zikr: every zikr that is in one of the lists, once. */
export function sumToday(my) {
  const own = arr(my.own), seen = new Set(); let s = 0;
  for (const c of arr(my.cats)) for (const k of arr(c.keys).concat(own.filter(o => o.cat === c.id).map(o => "own_" + o.id))) {
    if (!seen.has(k)) { seen.add(k); s += num(((my.counts || {})[k] || {}).d); }
  }
  return s;
}

/** What goes into the account, from the app's state. */
export function pack(S) {
  const my = S.my || {}, counts = isObj(my.counts) ? my.counts : {}, day = S.day || "", week = S.friWeek || "";
  const t = {}, c = {};
  for (const k of Object.keys(counts)) { const q = counts[k] || {}; if (num(q.t)) t[k] = num(q.t); if (num(q.d)) c[k] = num(q.d); }

  const hist = {}, days = {}, weeks = {};
  for (const d of Object.keys(my.hist || {})) if (d !== day && num(my.hist[d])) hist[d] = num(my.hist[d]);
  const today = sumToday(my); if (day && today) hist[day] = today;
  for (const d of Object.keys(S.days || {})) if (d !== day) { const x = S.days[d] && packDay(S.days[d].c, S.days[d].td); if (x) days[d] = x; }
  const td = packDay(c, S.todayDone); if (day && td) days[day] = td;

  const F = S.friSurah || {}, H = S.hiddenCards || {};
  for (const w of Object.keys(S.weeks || {})) if (w !== week) { const x = S.weeks[w] && packWeek(S.weeks[w]); if (x) weeks[w] = x; }
  const wk = packWeek({ n: S.fri && S.fri.total, done: F.done, hid: H.friday }); if (week && wk) weeks[week] = wk;

  const set = {};
  for (const k of SETTINGS) if (S[k] != null) set[k] = copy(S[k]);
  set.friSurah = {}; for (const k of ["sel", "for", "pid"]) if (F[k] != null) set.friSurah[k] = copy(F[k]);
  set.hiddenCards = {}; for (const k of Object.keys(H)) if (k !== "friday" && H[k]) set.hiddenCards[k] = true;

  const me = {}; if (S.me && S.me.start) me.start = S.me.start; if (S.me && S.me.since) me.since = S.me.since;
  return {
    people: arr(S.people).filter(p => p && p.id).map(packPerson),
    hid: [...new Set(arr(S.famHidden).filter(x => typeof x === "string"))].sort(),
    own: arr(my.own).filter(o => o && o.id).map(copy),
    combos: arr(my.combos).filter(o => o && o.id).map(copy),
    cats: arr(my.cats).filter(o => o && o.own && o.id).map(copy),
    t, hist: newest(hist, HIST_KEPT), days: newest(days, DAYS_KEPT), weeks: newest(weeks, WEEKS_KEPT),
    n: { zikr: num(S.myZikr), ameen: num(S.myAmeen), surah: num(S.mySurahs) },
    me, set,
  };
}
export function packPrefs(S) { const o = {}; for (const k of PREFS) if (S[k] != null) o[k] = S[k]; return o; }

/** A saved copy with anything damaged left out, so it can never stop the app from opening. */
export function clean(x) {
  if (!isObj(x)) return null;
  const nums = o => { const r = {}; if (isObj(o)) for (const k of Object.keys(o)) if (num(o[k])) r[k] = num(o[k]); return r; };
  const items = l => { const ids = new Set(); return arr(l).filter(o => isObj(o) && typeof o.id === "string" && o.id && !ids.has(o.id) && ids.add(o.id)); };
  const days = {}, weeks = {};
  for (const d of Object.keys(isObj(x.days) ? x.days : {})) { const v = isObj(x.days[d]) && packDay(x.days[d].c, x.days[d].td); if (v) days[d] = v; }
  for (const w of Object.keys(isObj(x.weeks) ? x.weeks : {})) { const v = isObj(x.weeks[w]) && packWeek(x.weeks[w]); if (v) weeks[w] = v; }
  const set = {}, xs = isObj(x.set) ? x.set : {};
  for (const k of SETTINGS) if (xs[k] != null) set[k] = copy(xs[k]);
  set.friSurah = isObj(xs.friSurah) ? copy(xs.friSurah) : {}; set.hiddenCards = isObj(xs.hiddenCards) ? copy(xs.hiddenCards) : {};
  const n = isObj(x.n) ? x.n : {}, me = isObj(x.me) ? x.me : {};
  return {
    people: items(x.people).filter(p => typeof p.en === "string").map(packPerson),
    hid: [...new Set(arr(x.hid).filter(v => typeof v === "string"))].sort(),
    own: items(x.own).filter(o => typeof o.text === "string").map(copy),
    combos: items(x.combos).filter(o => Array.isArray(o.steps) && isObj(o.prog)).map(copy),
    cats: items(x.cats).filter(o => o.own && Array.isArray(o.keys)).map(copy),
    t: nums(x.t), hist: newest(nums(x.hist), HIST_KEPT), days: newest(days, DAYS_KEPT), weeks: newest(weeks, WEEKS_KEPT),
    n: { zikr: num(n.zikr), ameen: num(n.ameen), surah: num(n.surah) },
    me: Object.assign({}, num(me.start) ? { start: num(me.start) } : {}, typeof me.since === "string" ? { since: me.since } : {}),
    set,
  };
}

/** Puts a saved copy into the app's state. S.day and S.friWeek must already be this phone's own dates. */
export function unpack(S, x) {
  const fam = new Map(arr(S.people).filter(p => p && p.fpid && p.fam).map(p => [p.fpid, p.fam]));
  S.people = x.people.map(p => Object.assign({ ar: p.en, rel: "other", g: "m", death: null, burial: "", by: 0, rem: {} }, copy(p), { fam: (p.fpid && fam.get(p.fpid)) || null }));
  S.famHidden = x.hid.slice();

  const M = S.my, day = S.day, today = x.days[day] || {}, counts = {};
  for (const k of new Set(Object.keys(x.t).concat(Object.keys(today.c || {})))) counts[k] = { d: num((today.c || {})[k]), t: num(x.t[k]) };
  const hist = Object.assign({}, x.hist); delete hist[day];
  S.my = Object.assign({}, M, { own: copy(x.own), combos: copy(x.combos), cats: arr(M.cats).filter(c => !c.own).concat(copy(x.cats)), counts, hist });
  S.todayDone = num(today.td);
  S.days = copy(x.days); delete S.days[day];

  const week = S.friWeek, w = x.weeks[week] || {};
  S.weeks = copy(x.weeks); delete S.weeks[week];
  S.fri = Object.assign({}, S.fri, { total: num(w.n) });
  S.friSurah = Object.assign({}, S.friSurah, copy(x.set.friSurah), { done: arr(w.done).slice() });
  S.hiddenCards = Object.assign({}, copy(x.set.hiddenCards), { friday: !!w.hid });

  S.myZikr = x.n.zikr; S.myAmeen = x.n.ameen; S.mySurahs = x.n.surah;
  S.me = Object.assign({}, S.me, x.me);
  for (const k of SETTINGS) if (x.set[k] != null) S[k] = isObj(x.set[k]) && isObj(S[k]) && k !== "readPos" ? Object.assign({}, S[k], copy(x.set[k])) : copy(x.set[k]);
  return S;
}

/** A new day on this phone: the old day's numbers are put away under its date, and the new day's are taken out if another phone already started it. */
export function turnDay(S, day) {
  const M = S.my, was = S.day; M.hist = M.hist || {}; M.counts = M.counts || {}; S.days = S.days || {};
  if (was && was !== day) {
    const sum = sumToday(M); if (sum > 0) M.hist[was] = sum; else delete M.hist[was];
    const c = {}; for (const k of Object.keys(M.counts)) if (M.counts[k] && num(M.counts[k].d)) c[k] = num(M.counts[k].d);
    const d = packDay(c, S.todayDone); if (d) S.days[was] = d; else delete S.days[was];
  }
  if (was !== day) {
    const next = S.days[day] || {}; delete S.days[day]; delete M.hist[day];
    for (const k of Object.keys(M.counts)) if (M.counts[k]) M.counts[k].d = 0;
    for (const k of Object.keys(next.c || {})) { const q = M.counts[k] || (M.counts[k] = { d: 0, t: 0 }); q.d = num(next.c[k]); }
    S.todayDone = num(next.td);
    S.day = day;
  }
  S.days = newest(S.days, DAYS_KEPT); M.hist = newest(M.hist, HIST_KEPT);
}
/** The same for the Friday page: each Friday has its own numbers. */
export function turnWeek(S, week) {
  const was = S.friWeek; S.weeks = S.weeks || {}; S.hiddenCards = S.hiddenCards || {}; S.friSurah = S.friSurah || { done: [] };
  if (was === week) return;
  if (was) { const w = packWeek({ n: S.fri && S.fri.total, done: S.friSurah.done, hid: S.hiddenCards.friday }); if (w) S.weeks[was] = w; else delete S.weeks[was]; }
  const next = S.weeks[week] || (was ? {} : null); delete S.weeks[week];
  if (next) { S.fri = { total: num(next.n), people: 0 }; S.friSurah.done = arr(next.done).slice(); S.hiddenCards.friday = !!next.hid; }
  S.friWeek = week; S.weeks = newest(S.weeks, WEEKS_KEPT);
}

/** Is there something in this list that would be missed? */
export function isEmptyList(x) {
  return !x.people.length && !x.own.length && !x.cats.length && !Object.keys(x.t).length && !x.n.zikr && !x.n.ameen && !x.n.surah;
}

/** For "is there anything new to save". Two things are not a change of this list: the name and dates of someone who follows a family
    (the family has those), and a day's sum when its counts are there too (each version of the app may group them a little differently). */
export function forCompare(x, linked) {
  const hist = Object.assign({}, x.hist); for (const d of Object.keys(x.days)) delete hist[d];
  const people = !linked || !linked.size ? x.people
    : x.people.map(p => { if (!linked.has(p.id)) return p; const q = Object.assign({}, p); for (const k of ["en", "ar", "g", "death", "burial"]) delete q[k]; return q; });
  return canon(Object.assign({}, x, { hist, people }));
}
