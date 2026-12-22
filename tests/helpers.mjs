// Small stand-ins used by the tests: the parts of the app's state that go into an account, and a seeded random source.
import { turnDay, turnWeek } from "../src/list.mjs";

export function rng(seed) {
  let a = seed >>> 0;
  const f = () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  f.int = n => Math.floor(f() * n);
  f.pick = l => l[f.int(l.length)];
  return f;
}
let serial = 0;
export const newId = p => p + (++serial).toString(36);

export function freshS(start = 1700000000000, day = "2026-12-22", week = "2026-12-18") {
  return {
    people: [], famHidden: [],
    my: { cats: [{ id: "forgive", nm: "catForgive", ic: "🤲", keys: ["astagh", "tawwab"] }, { id: "rizq", nm: "catRizq", ic: "🌾", keys: ["rizq1", "astagh"] }],
      own: [], combos: [{ id: "cb1", cat: "rizq", name: "My rizq combo", steps: [{ k: "astagh", n: 100 }, { k: "rizq1", n: 100 }], prog: { idx: 0, mine: 0 }, done: 0 }], counts: {}, hist: {}, week: 0, streak: 0, open: "forgive" },
    myZikr: 0, myAmeen: 0, mySurahs: 0, todayDone: 0, memberDays: 0,
    me: { name: "", since: "December 2026", code: "", joinedByCode: 0, start },
    fri: { total: 0, people: 0 }, friSurah: { sel: ["yasin", "mulk"], done: [], for: "all", pid: null }, hiddenCards: {},
    todayCfg: { sel: ["subhan", "hamd", "akbar"], n: 33 }, dz: { sel: ["ighfir"], n: 33, personId: null }, anniv: { personId: null, sel: { duas: true }, counts: { tahlil: 100 } },
    duaCount: 1, ztarget: 33, pace: "steady", ppm: 60, meaning: true, readMode: "en", hijriAdj: 0, readPos: {},
    lang: "en", night: "auto", motion: true, sound: true, cstyle: "beads", scale: 1,
    day, friWeek: week,
  };
}
export const clone = x => JSON.parse(JSON.stringify(x));

/** What a person can do in the app, on one phone. Each returns what it changed, so a test can work out the right answer. */
export const OPS = {
  zikr(S, k, times) { const c = S.my.counts[k] || (S.my.counts[k] = { d: 0, t: 0 }); c.d += times; c.t += times; S.myZikr += times; },
  undo(S, k) { const c = S.my.counts[k]; if (!c || !c.d) return false; c.d--; c.t = Math.max(0, c.t - 1); S.myZikr = Math.max(0, S.myZikr - 1); return true; },
  today(S, times) { S.todayDone += times; S.myZikr += times; },
  friday(S, times) { S.fri.total += times; S.myZikr += times; },
  surah(S, k) { const i = S.friSurah.done.indexOf(k); if (i < 0) S.friSurah.done.push(k); else S.friSurah.done.splice(i, 1); },
  read(S, id, times) { const p = S.people.find(x => x.id === id); if (!p) return false; p.total += times; S.myZikr += times; return true; },
  dua(S, id) { const p = S.people.find(x => x.id === id); if (!p) return false; p.duas = (p.duas || 0) + 1; S.myAmeen++; return true; },
  add(S, id, name, rel = "uncle", g = "m") { S.people.push({ id, en: name, ar: name, rel, g, death: null, burial: "", total: 0, by: 0, rem: { yearly: false } }); },
  rename(S, id, name) { const p = S.people.find(x => x.id === id); if (!p) return false; p.en = p.ar = name; return true; },
  remove(S, id) { const p = S.people.find(x => x.id === id); if (!p) return false; S.people = S.people.filter(x => x !== p); if (p.fpid) S.famHidden = [...new Set((S.famHidden || []).concat(p.fpid))]; return true; },
  priv(S, id, pv, text) { const p = S.people.find(x => x.id === id); if (!p) return false; (p.priv = p.priv || []).push({ id: pv, text }); return true; },
  own(S, id, text, cat = "forgive") { S.my.own.push({ id, text, cnt: 33, cat }); },
  delOwn(S, id) { S.my.own = S.my.own.filter(o => o.id !== id); S.my.combos.forEach(cb => { cb.steps = cb.steps.filter(x => x.k !== "own_" + id); }); S.my.combos = S.my.combos.filter(cb => cb.steps.length); },
  cat(S, id, name) { S.my.cats.push({ id, name, ic: "⭐", keys: [], own: true }); },
  delCat(S, id) { S.my.cats = S.my.cats.filter(c => c.id !== id); S.my.own = S.my.own.filter(o => o.cat !== id); S.my.combos = S.my.combos.filter(x => x.cat !== id); },
  clock(S, day, week) { turnDay(S, day); if (week) turnWeek(S, week); },
};
