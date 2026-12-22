// Two phones, one list: nothing counted is lost, nothing is counted twice, and an edit or a removal stays.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pack, unpack, same, canon, clean, turnDay, turnWeek, sumToday, isEmptyList, forCompare, HIST_KEPT, DAYS_KEPT } from "../src/list.mjs";
import { merge3, mergeUnknown, combine, samePerson } from "../src/merge.mjs";
import { rng, freshS, clone, OPS, newId } from "./helpers.mjs";

const eq = (a, b, m) => assert.deepEqual(JSON.parse(canon(a)), JSON.parse(canon(b)), m);
const on = (S, f) => { const x = clone(S); f(x); return x; };
/* both phones start from S; each does its own thing; the result as it lands on phone A */
function both(S, fa, fb) { const base = pack(S), a = pack(on(S, fa)), b = pack(on(S, fb)); return { base, a, b, m: merge3(base, a, b).list, r: merge3(base, b, a).list }; }
const who = (x, id) => x.people.find(p => p.id === id);

function family() {
  const S = freshS();
  OPS.add(S, "p1", "Father", "father"); OPS.add(S, "p2", "Aunt", "aunt", "f"); OPS.read(S, "p1", 100); OPS.dua(S, "p1"); OPS.priv(S, "p1", "v1", "first dua");
  OPS.zikr(S, "astagh", 10); OPS.own(S, "o1", "my own zikr"); OPS.today(S, 6);
  return S;
}

test("counts made on both phones at once are added together", () => {
  const { m, r } = both(family(), A => { OPS.zikr(A, "astagh", 5); OPS.read(A, "p1", 5); OPS.dua(A, "p1"); OPS.today(A, 5); }, B => { OPS.zikr(B, "astagh", 7); OPS.read(B, "p1", 7); OPS.today(B, 7); });
  for (const x of [m, r]) {
    assert.equal(x.t.astagh, 22); assert.equal(x.days["2026-12-22"].c.astagh, 22); assert.equal(x.hist["2026-12-22"], 22);
    assert.equal(who(x, "p1").total, 112); assert.equal(who(x, "p1").duas, 2); assert.equal(x.days["2026-12-22"].td, 18);
    assert.equal(x.n.zikr, 116 + 36); assert.equal(x.n.ameen, 2);
  }
});
test("taking a count back on one phone is kept too", () => {
  const { m } = both(family(), A => { for (let i = 0; i < 3; i++) OPS.undo(A, "astagh"); }, B => OPS.zikr(B, "astagh", 7));
  assert.equal(m.t.astagh, 14); assert.equal(m.days["2026-12-22"].c.astagh, 14);
  const all = both(family(), A => { for (let i = 0; i < 10; i++) OPS.undo(A, "astagh"); }, B => OPS.dua(B, "p1")).m;
  assert.equal(all.t.astagh, undefined); assert.equal(all.hist["2026-12-22"], undefined); assert.deepEqual(all.days["2026-12-22"], { td: 6 });
});
test("an edit on one phone is not undone by the other", () => {
  const { m, r } = both(family(), A => OPS.rename(A, "p1", "Abu Ahmed"), B => OPS.zikr(B, "astagh", 1));
  for (const x of [m, r]) { assert.equal(who(x, "p1").en, "Abu Ahmed"); assert.equal(x.t.astagh, 11); }
  const two = both(family(), A => OPS.rename(A, "p1", "Abu Ahmed"), B => { who(B, "p1").death = { prec: "year", cal: "g", y: 2019 }; }).m;
  assert.equal(who(two, "p1").en, "Abu Ahmed"); assert.equal(who(two, "p1").death.y, 2019);
});
test("a field that was cleared stays cleared", () => {
  const S = family(); who(S, "p1").burial = "isha"; who(S, "p1").death = { prec: "day", cal: "g", y: 2026, m: 11, d: 10 };
  const { m, r } = both(S, A => { who(A, "p1").burial = ""; who(A, "p1").death = null; }, B => OPS.read(B, "p1", 3));
  for (const x of [m, r]) { assert.equal(who(x, "p1").burial, undefined); assert.equal(who(x, "p1").death, undefined); assert.equal(who(x, "p1").total, 103); }
});
test("someone removed on one phone does not come back, unless the other phone read for them in the meantime", () => {
  const gone = both(family(), A => OPS.remove(A, "p2"), B => OPS.zikr(B, "astagh", 1));
  for (const x of [gone.m, gone.r]) assert.equal(who(x, "p2"), undefined);
  const read = both(family(), A => OPS.remove(A, "p2"), B => OPS.read(B, "p2", 9));
  for (const x of [read.m, read.r]) assert.equal(who(x, "p2").total, 9);
});
test("private duas and your own zikr: additions and removals from both phones", () => {
  const { m } = both(family(), A => { OPS.priv(A, "p1", "v2", "second"); OPS.own(A, "o2", "from A"); }, B => { who(B, "p1").priv = []; OPS.priv(B, "p1", "v3", "third"); OPS.delOwn(B, "o1"); });
  assert.deepEqual(who(m, "p1").priv.map(v => v.id).sort(), ["v2", "v3"]); assert.deepEqual(m.own.map(o => o.id), ["o2"]);
});
test("a zikr added to a list that the other phone removed keeps its list", () => {
  const S = family(); OPS.cat(S, "c_x", "Exams");
  const { m, r } = both(S, A => OPS.own(A, "o9", "for my exams", "c_x"), B => OPS.delCat(B, "c_x"));
  for (const x of [m, r]) { assert.deepEqual(x.cats.map(c => c.id), ["c_x"]); assert.ok(x.own.some(o => o.id === "o9")); }
});
test("a combo is not left without its steps", () => {
  const S = family(); S.my.combos.push({ id: "cb9", cat: "forgive", name: "Mine", steps: [{ k: "own_o1", n: 10 }], prog: { idx: 0, mine: 4 }, done: 1 });
  const { m } = both(S, A => OPS.delOwn(A, "o1"), B => { B.my.combos[1].done++; });
  assert.deepEqual(m.combos.map(c => c.id), ["cb1"]);
});

test("phones on different dates: each day keeps its own number", () => {
  const S = family();                                                  // 22 December, 10 counted
  const { m } = both(S, A => { OPS.zikr(A, "astagh", 5); OPS.clock(A, "2026-12-23"); OPS.zikr(A, "astagh", 2); }, B => OPS.zikr(B, "astagh", 7));
  assert.equal(m.hist["2026-12-22"], 22); assert.equal(m.hist["2026-12-23"], 2); assert.equal(m.t.astagh, 24);
  const A = on(S, x => OPS.clock(x, "2026-12-23")), B = clone(S);
  unpack(A, m); unpack(B, m);
  assert.equal(A.my.counts.astagh.d, 2); assert.equal(sumToday(A.my), 2); assert.equal(A.my.hist["2026-12-22"], 22); assert.equal(A.my.hist["2026-12-23"], undefined);
  assert.equal(B.my.counts.astagh.d, 22); assert.equal(B.my.hist["2026-12-23"], 2);
  eq(pack(A), m, "phone A has nothing new to save"); eq(pack(B), m, "phone B has nothing new to save");
  OPS.clock(B, "2026-12-23"); assert.equal(B.my.counts.astagh.d, 2); assert.equal(B.my.hist["2026-12-22"], 22); eq(pack(B), m, "a new day alone is nothing to save");
});
test("going back over midnight (a flight west) brings the day's number back", () => {
  const S = family(); OPS.clock(S, "2026-12-23"); OPS.zikr(S, "astagh", 3); const was = pack(S);
  OPS.clock(S, "2026-12-22"); assert.equal(S.my.counts.astagh.d, 10); assert.equal(S.todayDone, 6); eq(pack(S), was);
  OPS.clock(S, "2026-12-23"); assert.equal(S.my.counts.astagh.d, 3); assert.equal(S.my.hist["2026-12-22"], 10); eq(pack(S), was);
});
test("a new Friday starts empty and the last one is kept for a phone that is still on it", () => {
  const S = family(); OPS.friday(S, 40); OPS.surah(S, "yasin"); S.hiddenCards = { friday: true, tip: true };
  const A = on(S, x => OPS.clock(x, "2026-12-25", "2026-12-25")), B = clone(S), was = pack(S);
  assert.equal(A.fri.total, 0); assert.deepEqual(A.friSurah.done, []); assert.equal(A.hiddenCards.friday, false); assert.equal(A.hiddenCards.tip, true); eq(pack(A), was);
  OPS.friday(A, 5); OPS.friday(B, 2); const m = merge3(was, pack(A), pack(B)).list; unpack(A, m); unpack(B, m);
  assert.equal(A.fri.total, 5); assert.equal(B.fri.total, 42); assert.deepEqual(B.friSurah.done, ["yasin"]); eq(pack(A), m); eq(pack(B), m);
});
test("the first start of the app keeps the week it has", () => {
  const S = freshS(); S.friWeek = ""; S.fri.total = 7; turnWeek(S, "2026-12-18"); assert.equal(S.fri.total, 7); assert.equal(S.friWeek, "2026-12-18");
});
test("old days are tidied away without a fight between the phones", () => {
  const S = freshS(); const day = i => new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
  S.day = day(0); for (let i = 0; i < 430; i++) { OPS.clock(S, day(i)); OPS.zikr(S, "astagh", 1); }
  const base = pack(S); assert.equal(Object.keys(base.hist).length, HIST_KEPT); assert.equal(Object.keys(base.days).length, DAYS_KEPT);
  const A = clone(S), B = clone(S); OPS.clock(A, day(430)); OPS.zikr(A, "astagh", 1); OPS.zikr(B, "astagh", 4);
  const m = merge3(base, pack(A), pack(B)).list; assert.equal(Object.keys(m.hist).length, HIST_KEPT); assert.equal(m.hist[day(429)], 5); assert.equal(m.hist[day(430)], 1); assert.equal(m.t.astagh, 435);
  unpack(A, m); unpack(B, m); eq(pack(A), m); eq(pack(B), m);
});

test("a shared loved one that both phones added by themselves becomes one entry", () => {
  const S = family(), base = pack(S);
  const A = on(S, x => { who(x, "p1").fpid = "X"; OPS.read(x, "p1", 5); });                                                             // linked the entry it had
  const B = on(S, x => { x.people.push({ id: "fX", fpid: "X", en: "Father", ar: "Father", rel: "family", g: "m", total: 0, duas: 0 }); OPS.read(x, "fX", 3); });   // added a new one
  for (const [a, b, id] of [[A, B, "p1"], [B, A, "p1"]]) {
    const r = merge3(base, pack(a), pack(b)), l = r.list.people.filter(p => p.fpid === "X");
    assert.equal(l.length, 1); assert.equal(l[0].total, 108); assert.equal(l[0].rel, "father"); assert.equal(l[0].id, id); assert.equal(r.ids.fX, "p1");
  }
  // later, a phone that still had both entries gets the joined one: only what it read since is added
  const m = merge3(base, pack(A), pack(B)).list, C = clone(S); unpack(C, pack(B)); const old = pack(C); OPS.read(C, "fX", 2);
  const again = merge3(old, pack(C), m).list.people.filter(p => p.fpid === "X" || p.id === "p1"); assert.equal(again.length, 1); assert.equal(again[0].total, 110);
});
test("choosing who someone is to you wins over 'not said yet'", () => {
  const S = freshS(); const base = pack(S), P = { id: "fX", fpid: "X", en: "Bibi", g: "f", rel: "family", total: 0 };
  const A = on(S, x => x.people.push(clone(P))), B = on(S, x => x.people.push(Object.assign(clone(P), { rel: "grandmother" })));
  assert.equal(who(merge3(base, pack(A), pack(B)).list, "fX").rel, "grandmother"); assert.equal(who(merge3(base, pack(B), pack(A)).list, "fX").rel, "grandmother");
});
test("someone removed from the list stays away after the family's copy of the name changed", () => {
  const S = freshS(); S.people.push({ id: "fX", fpid: "X", en: "Bibi", ar: "Bibi", rel: "family", g: "f", total: 4 }); const base = pack(S);
  const A = on(S, x => OPS.remove(x, "fX")), B = on(S, x => { who(x, "fX").en = "Bibi Jan"; });
  for (const x of [merge3(base, pack(A), pack(B)).list, merge3(base, pack(B), pack(A)).list]) { assert.equal(who(x, "fX"), undefined); assert.deepEqual(x.hid, ["X"]); }
});
test("following a family's name is not a change to save", () => {
  const S = freshS(); S.people.push({ id: "fX", fpid: "X", fam: "c1", en: "Bibi", ar: "Bibi", rel: "family", g: "f", total: 4 });
  const was = pack(S), linked = new Set(["fX"]); who(S, "fX").en = "Bibi Jan"; assert.equal(forCompare(pack(S), linked), forCompare(was, linked)); assert.notEqual(canon(pack(S)), canon(was));
  who(S, "fX").rel = "aunt"; assert.notEqual(forCompare(pack(S), linked), forCompare(was, linked));
});

test("first sign-in with a list on both sides: everyone is kept, counts add up, the same person is one entry", () => {
  const A = family(), B = freshS(1650000000000); OPS.add(B, "q1", " father ", "father"); OPS.read(B, "q1", 50); OPS.priv(B, "q1", "w1", "from the account"); OPS.add(B, "q2", "Teacher", "teacher"); OPS.zikr(B, "astagh", 4);
  A.dz.personId = "p1";
  const { list, ids } = combine(pack(A), pack(B));
  assert.deepEqual(list.people.map(p => p.en.trim().toLowerCase()).sort(), ["aunt", "father", "teacher"]);
  const f = list.people.find(p => p.en.trim().toLowerCase() === "father"); assert.equal(f.total, 150); assert.equal(f.duas, 1); assert.deepEqual(f.priv.map(v => v.id).sort(), ["v1", "w1"]);
  assert.equal(list.t.astagh, 14); assert.equal(list.n.zikr, 116 + 54); assert.equal(list.me.start, 1650000000000); assert.equal(list.set.dz.personId, f.id); assert.equal(ids.p1 || ids.q1, f.id);
});
test("a phone put back from a backup is not counted twice", () => {
  const S = family(), old = pack(S), now = pack(on(S, x => { OPS.zikr(x, "astagh", 30); OPS.read(x, "p1", 5); }));
  for (const m of [combine(old, now).list, combine(now, old).list, mergeUnknown(old, now).list]) { assert.equal(m.t.astagh, 40); assert.equal(who(m, "p1").total, 105); assert.equal(m.people.length, 2); assert.equal(m.hist["2026-12-22"], 40); }
});
test("two people with the same name but different dates or relations stay two people", () => {
  const p = (rel, y) => ({ en: "Fatima", g: "f", rel, death: y ? { prec: "year", cal: "g", y } : null });
  assert.ok(samePerson(p("aunt", 2001), p("aunt"))); assert.ok(!samePerson(p("aunt", 2001), p("aunt", 2010))); assert.ok(!samePerson(p("aunt"), p("friend"))); assert.ok(samePerson(p("aunt"), p("family")));
});
test("damaged copies cannot stop the app", () => {
  for (const x of [null, 5, "x", [], {}, { people: 3, own: {}, t: [], days: { "2026-12-22": 4, bad: {} }, weeks: 1, n: null, me: null, set: 7 }, { people: [null, {}, { id: "a" }, { id: "b", en: "B", total: -5, priv: "no", rem: 1 }] }]) {
    const c = clean(x); if (!c) continue; const S = freshS(); unpack(S, c); pack(S); assert.ok(S.people.every(p => p.id && p.en));
  }
  assert.ok(isEmptyList(clean({}))); assert.ok(!isEmptyList(pack(family())));
});

/* ---------------------------------------------------------------- thousands of random days on two phones, checked against a plain sum of what was done */
function randomOps(S, r, count, shared, log) {
  for (let i = 0; i < count; i++) {
    const p = S.people.length ? r.pick(S.people).id : null, k = r.pick(["astagh", "tawwab", "rizq1"]), n = 1 + r.int(40);
    switch (r.int(14)) {
      case 0: case 1: case 2: OPS.zikr(S, k, n); log.t[k] = (log.t[k] || 0) + n; log.zikr += n; log.day(S.day, n); break;
      case 3: if (OPS.undo(S, k)) { log.t[k] = (log.t[k] || 0) - 1; log.zikr--; log.day(S.day, -1); } break;
      case 4: OPS.today(S, n); log.zikr += n; break;
      case 5: OPS.friday(S, n); log.zikr += n; log.fri[S.friWeek] = (log.fri[S.friWeek] || 0) + n; break;
      case 6: case 7: if (p) { OPS.read(S, p, n); log.p[p] = (log.p[p] || 0) + n; log.zikr += n; log.touch.add(p); } break;
      case 8: if (p) { OPS.dua(S, p); log.ameen++; log.touch.add(p); } break;
      case 9: { const id = newId("p"); OPS.add(S, id, "Name " + id); log.added.add(id); break; }
      case 10: if (p && r() < 0.5) { OPS.remove(S, p); log.removed.add(p); log.added.delete(p); } break;
      case 11: if (p) { const nm = "Renamed " + newId("n"); OPS.rename(S, p, nm); log.name[p] = nm; log.touch.add(p); } break;
      case 12: if (p) { const v = newId("v"); OPS.priv(S, p, v, "dua " + v); (log.priv[p] = log.priv[p] || []).push(v); log.touch.add(p); } break;
      case 13: if (r() < 0.3) { const d = new Date(S.day + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + 1); const day = d.toISOString().slice(0, 10), w = new Date(d); w.setUTCDate(w.getUTCDate() - ((w.getUTCDay() + 2) % 7)); OPS.clock(S, day, w.toISOString().slice(0, 10)); } break;
    }
  }
}
const newLog = () => ({ t: {}, zikr: 0, ameen: 0, fri: {}, p: {}, touch: new Set(), added: new Set(), removed: new Set(), name: {}, priv: {}, h: {}, day(d, n) { this.h[d] = (this.h[d] || 0) + n; } });
test("random use of two phones: 3,000 rounds", () => {
  for (let seed = 1; seed <= 3000; seed++) {
    const r = rng(seed), S = freshS(), l0 = newLog(); randomOps(S, r, 10 + r.int(30), null, l0);
    const base = pack(S), A = clone(S), B = clone(S), la = newLog(), lb = newLog();
    randomOps(A, r, r.int(25), null, la); randomOps(B, r, r.int(25), null, lb);
    const a = pack(A), b = pack(B), m = merge3(base, a, b).list, v = merge3(base, b, a).list, at = "seed " + seed;
    for (const x of [m, v]) {
      for (const k of ["astagh", "tawwab", "rizq1"]) assert.equal(x.t[k] || 0, Math.max(0, (l0.t[k] || 0) + (la.t[k] || 0) + (lb.t[k] || 0)), at + " " + k);   // both can take back the same count
      assert.equal(x.n.zikr, l0.zikr + la.zikr + lb.zikr, at); assert.equal(x.n.ameen, l0.ameen + la.ameen + lb.ameen, at);
      for (const d of new Set([...Object.keys(la.h), ...Object.keys(lb.h)])) assert.ok((x.hist[d] || 0) - ((l0.h[d] || 0) + (la.h[d] || 0) + (lb.h[d] || 0)) in { 0: 1, 1: 1, 2: 1, 3: 1 }, at + " " + d);
      const ids = new Set(x.people.map(p => p.id)); assert.equal(ids.size, x.people.length, at);
      for (const p of base.people) {
        const ra = la.removed.has(p.id), rb = lb.removed.has(p.id), ta = la.touch.has(p.id), tb = lb.touch.has(p.id);
        const expect = (!ra && !rb) || (ra && !rb && tb) || (rb && !ra && ta);
        assert.equal(ids.has(p.id), expect, at + " " + p.id + (expect ? " was lost" : " came back"));
        if (!ra && !rb) {
          const q = x.people.find(y => y.id === p.id); assert.equal(q.total, p.total + (la.p[p.id] || 0) + (lb.p[p.id] || 0), at);
          const na = la.name[p.id], nb = lb.name[p.id]; assert.ok([na, nb].filter(Boolean).concat(na || nb ? [] : [p.en]).includes(q.en), at + " name");
          const pv = (p.priv || []).map(v => v.id).concat(la.priv[p.id] || [], lb.priv[p.id] || []).sort(); assert.deepEqual((q.priv || []).map(v => v.id).sort(), pv, at + " private duas");
        }
      }
      for (const id of [...la.added, ...lb.added]) assert.ok(ids.has(id), at + " added " + id);
    }
    // nobody else changed anything: the result is exactly the changed copy
    eq(merge3(base, a, base).list, a, at); eq(merge3(base, base, b).list, b, at); eq(merge3(base, a, a).list.people.map(p => p.id), a.people.map(p => p.id), at);
    // put on the phone and taken off again, it is the same copy: a phone never saves something it just received
    for (const P of [A, B]) { const x = clone(P); unpack(x, m); eq(pack(x), m, at + " " + P.day); }
  }
});
