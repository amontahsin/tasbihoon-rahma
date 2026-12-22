// Tasbihoon Rahma, version 2: putting two copies of a list together.
// merge3(base, a, b): both copies started from base, the last copy both sides had. Counts add up what each side added;
//   an edit or a removal made on one side is kept, unless the other side changed that same thing too.
// combine(a, b): two lists with no common copy (a phone and an account that each already have one).
import { same, isObj, num, clean, newest, HIST_KEPT, DAYS_KEPT, WEEKS_KEPT, SETTINGS } from "./list.mjs";

const copy = x => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
const added = (o, a, b) => Math.max(0, num(a) + num(b) - num(o));
const highest = (o, a, b) => Math.max(num(a), num(b));

/* one value: whoever changed it wins; when both did, this phone's (a) */
function pick(o, a, b, noBase) {
  if (noBase) return a === undefined ? b : a;
  return same(a, o) ? b : a;
}
function fields(o, a, b, noBase, keys) {
  const out = {}; o = o || {}; a = a || {}; b = b || {};
  for (const k of keys || new Set(Object.keys(a).concat(Object.keys(b)))) { const v = pick(o[k], a[k], b[k], noBase); if (v !== undefined) out[k] = copy(v); }
  return out;
}
function counters(o, a, b, cnt) {
  const out = {}; o = o || {}; a = a || {}; b = b || {};
  for (const k of new Set(Object.keys(a).concat(Object.keys(b)))) { const v = cnt(o[k], a[k], b[k]); if (v) out[k] = v; }
  return out;
}
/* Numbers kept under a date. A side keeps only its newest dates: an older one that it no longer has was tidied away, not taken back. */
function dated(o, a, b, keep, one) {
  const out = {}; o = o || {}; a = a || {}; b = b || {};
  const tidied = (side, k) => !(k in side) && Object.keys(side).filter(d => d > k).length >= keep;
  for (const k of new Set(Object.keys(a).concat(Object.keys(b)))) {
    const v = tidied(a, k) ? b[k] : tidied(b, k) ? a[k] : one(o[k], a[k], b[k]);
    if (v && !(isObj(v) && !Object.keys(v).length)) out[k] = copy(v);
  }
  return newest(out, keep);
}
function setOf(o, a, b, noBase) {
  const O = new Set(o || []), A = new Set(a || []), B = new Set(b || []), out = [];
  for (const x of new Set([...B, ...A])) if ((A.has(x) && B.has(x)) || (!noBase && !O.has(x)) || noBase) out.push(x);
  return out.sort();
}
/* a list of things with ids. The order is b's, with what a added after it. */
function list(o, a, b, opt) {
  const O = new Map((o || []).map(x => [x.id, x])), A = new Map((a || []).map(x => [x.id, x])), B = new Map((b || []).map(x => [x.id, x]));
  const out = [], bare = opt.bare || (x => x), kept = (was, now) => !was || opt.noBase || !same(bare(was), bare(now));
  for (const y of B.values()) {
    const x = A.get(y.id);
    if (x) out.push(opt.one(O.get(y.id), x, y));
    else if (kept(O.get(y.id), y)) out.push(copy(y));             // added there, or changed there after it was removed here
  }
  for (const x of A.values()) if (!B.has(x.id) && kept(O.get(x.id), x)) out.push(copy(x));
  return out;
}

/* what makes a change of a loved one the person's own: not the name and dates that follow the family */
const FAMILY_FIELDS = ["en", "ar", "g", "death", "burial"];
function ownPart(p) { if (!p.fpid) return p; const q = Object.assign({}, p); for (const k of FAMILY_FIELDS) delete q[k]; return q; }

function mergePerson(o, a, b, how) {
  const out = fields(o, a, b, how.noBase);
  out.id = b.id;
  const w = o || {};
  out.total = how.cnt(w.total, a.total, b.total); out.duas = how.cnt(w.duas, a.duas, b.duas);
  const priv = list(w.priv, a.priv, b.priv, { noBase: how.noBase, one: (q, x, y) => fields(q, x, y, how.noBase) });
  if (priv.length) out.priv = priv; else delete out.priv;
  const rem = fields(w.rem, a.rem, b.rem, how.noBase); if (Object.keys(rem).length) out.rem = rem; else delete out.rem;
  // "family" only means that nobody has said yet who this person is to you
  if (a.rel !== b.rel && (a.rel === "family" || b.rel === "family") && !(o && o.rel !== "family")) out.rel = a.rel === "family" ? b.rel : a.rel;
  return out;
}
/* the same shared loved one can sit under two ids (each phone added it by itself): one entry stays, and it gets only what was added since */
function fold(into, extra, was, how) {
  into.total = how.max ? Math.max(num(into.total), num(extra.total)) : Math.max(0, num(into.total) + num(extra.total) - num(was && was.total));
  into.duas = how.max ? Math.max(num(into.duas), num(extra.duas)) : Math.max(0, num(into.duas) + num(extra.duas) - num(was && was.duas));
  const old = new Set(((was && was.priv) || []).map(v => v.id)), have = new Set((into.priv || []).map(v => v.id));
  const more = (extra.priv || []).filter(v => !have.has(v.id) && !old.has(v.id)); if (more.length) into.priv = (into.priv || []).concat(copy(more));
  if (into.rel === "family" && extra.rel && extra.rel !== "family") into.rel = extra.rel;
}
function mergePeople(o, a, b, how, ids) {
  const O = new Map((o || []).map(p => [p.id, p])), inA = new Map(a.map(p => [p.id, p])), inB = new Map(b.map(p => [p.id, p]));
  const both = new Map(), byFam = new Map(), out = [];
  const note = p => { if (p.fpid && !byFam.has(p.fpid)) byFam.set(p.fpid, p); return p; };
  for (const y of b) { const x = inA.get(y.id); if (x) both.set(y.id, note(mergePerson(O.get(y.id), x, y, how))); }
  // an entry that only one side has: a second entry of the same shared person joins the first one; the rest were added, or removed on the other side
  const single = p => {
    const was = O.get(p.id), twin = p.fpid && byFam.get(p.fpid);
    if (twin) { fold(twin, p, was, how); ids[p.id] = twin.id; }
    else if (!was || how.noBase || !same(ownPart(was), ownPart(p))) out.push(note(copy(p)));
  };
  for (const y of b) { if (both.has(y.id)) out.push(both.get(y.id)); else single(y); }
  for (const x of a) if (!inB.has(x.id)) single(x);
  // two entries for one shared person that were both there already
  return out.filter(p => { const q = p.fpid && byFam.get(p.fpid); if (!q || q === p) return true; fold(q, p, null, how); ids[p.id] = q.id; return false; });
}

function build(o, a, b, how) {
  const ids = {}, w = o || {}, nb = how.noBase, cnt = how.cnt;
  const people = mergePeople(w.people, a.people, b.people, how, ids);
  const plain = { noBase: nb, one: (q, x, y) => fields(q, x, y, nb) };
  const day = (q, x, y) => { q = q || {}; x = x || {}; y = y || {}; const c = counters(q.c, x.c, y.c, cnt), td = cnt(q.td, x.td, y.td), d = {}; if (Object.keys(c).length) d.c = c; if (td) d.td = td; return d; };
  const week = (q, x, y) => { q = q || {}; x = x || {}; y = y || {}; const d = {}, n = cnt(q.n, x.n, y.n), done = setOf(q.done, x.done, y.done, nb); if (n) d.n = n; if (done.length) d.done = done; if (pick(q.hid, x.hid, y.hid, nb)) d.hid = true; return d; };
  const present = new Set(people.map(p => p.fpid).filter(Boolean));
  const ws = w.set || {}, set = {};
  for (const k of SETTINGS.concat("friSurah", "hiddenCards")) {
    const x = a.set[k], y = b.set[k];
    const v = isObj(x) && isObj(y) ? fields(ws[k], x, y, nb) : pick(ws[k], x, y, nb); if (v !== undefined) set[k] = copy(v);
  }
  for (const [k, f] of [["dz", "personId"], ["anniv", "personId"], ["friSurah", "pid"]]) if (set[k] && ids[set[k][f]]) set[k][f] = ids[set[k][f]];
  const older = (num(a.me.start) || Infinity) <= (num(b.me.start) || Infinity) ? a.me : b.me;
  const out = {
    people, hid: setOf(w.hid, a.hid, b.hid, nb).filter(f => !present.has(f)),
    own: list(w.own, a.own, b.own, plain),
    combos: list(w.combos, a.combos, b.combos, { noBase: nb, bare: c => Object.assign({}, c, { prog: 0 }), one: (q, x, y) => Object.assign(fields(q, x, y, nb), { done: cnt(q && q.done, x.done, y.done) }) }),
    cats: list(w.cats, a.cats, b.cats, plain),
    t: counters(w.t, a.t, b.t, cnt),
    hist: dated(w.hist, a.hist, b.hist, HIST_KEPT, cnt), days: dated(w.days, a.days, b.days, DAYS_KEPT, day), weeks: dated(w.weeks, a.weeks, b.weeks, WEEKS_KEPT, week),
    n: { zikr: 0, ameen: 0, surah: 0 }, me: copy(older), set,
  };
  for (const k of ["zikr", "ameen", "surah"]) out.n[k] = cnt(w.n && w.n[k], a.n[k], b.n[k]);
  if (!how.noBase) for (const d of Object.keys(out.days)) {        // the same count taken back on both phones is one count: the day's sum has to say so too
    const c = x => ((x.days || {})[d] || {}).c || {}, O = c(w), A = c(a), B = c(b); let twice = 0;
    for (const k of Object.keys(O)) twice += Math.max(0, num(O[k]) - num(A[k]) - num(B[k]));
    if (twice) out.hist[d] = num(out.hist[d]) + twice;
  }
  tidy(out, a.cats.concat(b.cats));
  return { list: clean(out), ids };
}
/* a combo needs its steps, and a zikr that was just added keeps the list it was added to, even if the other phone removed that list */
function tidy(x, allCats) {
  const own = new Set(x.own.map(o => "own_" + o.id));
  x.combos = x.combos.filter(c => { c.steps = (c.steps || []).filter(s => !String(s.k).startsWith("own_") || own.has(s.k)); return c.steps.length; });
  for (const c of x.combos) if (!isObj(c.prog) || !(c.prog.idx < c.steps.length)) c.prog = { idx: 0, mine: 0 };
  const have = new Set(x.cats.map(c => c.id));
  for (const z of x.own.concat(x.combos)) if (z.cat && !have.has(z.cat)) { const c = allCats.find(q => q.id === z.cat); if (c) { x.cats.push(copy(c)); have.add(c.id); } }
}

/** Both copies started from the same one. Returns { list, ids } where ids maps an entry that was joined into another one. */
export function merge3(base, a, b) { return build(base, a, b, { cnt: added }); }
/** The common copy is not known (a phone put back from an older backup): every count keeps the higher number, so nothing is counted twice. */
export function mergeUnknown(a, b) { return build(null, a, b, { cnt: highest, noBase: true, max: true }); }

const norm = s => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
/** The same loved one written down twice: same name, same relation, and dates that do not disagree. */
export function samePerson(x, y, anyRel) {
  if (norm(x.en) !== norm(y.en) || (x.g || "m") !== (y.g || "m")) return false;
  if (!anyRel && x.rel !== y.rel && x.rel !== "family" && y.rel !== "family") return false;
  const p = x.death, q = y.death; if (!p || !q) return true;
  if ((p.cal || "g") !== (q.cal || "g")) return false;
  return ["y", "m", "d"].every(k => p[k] == null || q[k] == null || +p[k] === +q[k]);
}
/** Did both lists start on the same phone? Then they share their early counts. */
export function sameStart(a, b) { return !!(num(a.me.start) && num(a.me.start) === num(b.me.start)); }
/** A phone's list (a) and an account's list (b), both already in use: everyone is kept and the counts add up. */
export function combine(a, b) {
  if (sameStart(a, b)) return mergeUnknown(a, b);
  const how = { cnt: added, noBase: true }, r = build(null, a, b, how), out = [];
  const fromA = new Set(a.people.map(p => p.id)), fromB = new Set(b.people.map(p => p.id));
  for (const p of r.list.people) {
    const q = out.find(x => !(x.fpid && p.fpid) && samePerson(x, p) && !(fromA.has(x.id) && fromA.has(p.id)) && !(fromB.has(x.id) && fromB.has(p.id)));
    if (!q) { out.push(p); continue; }
    fold(q, p, null, how); r.ids[p.id] = q.id;
    for (const k of ["death", "burial", "fpid"]) if (!q[k] && p[k]) q[k] = p[k];
  }
  r.list.people = out;
  for (const [k, f] of [["dz", "personId"], ["anniv", "personId"], ["friSurah", "pid"]]) { const s = r.list.set[k]; if (s && r.ids[s[f]]) s[f] = r.ids[s[f]]; }
  return r;
}
