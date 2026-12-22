// Pretend phones, a pretend account and a clock that can be moved: lost connections, apps closed in the middle of a save,
// answers that never arrive. At the end every phone must show the same list, with every count in it exactly once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pack, unpack, clean, canon, turnDay, turnWeek, packPrefs, LIST_V } from "../src/list.mjs";
import { createSync, gapFor, SAVE, byteLength } from "../src/sync.mjs";
import { rng, freshS, clone, OPS, newId } from "./helpers.mjs";

const HOUR = 36e5, DAY = 864e5;
const dayOf = ms => new Date(ms).toISOString().slice(0, 10);
const weekOf = ms => { const d = new Date(ms); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 2) % 7)); return d.toISOString().slice(0, 10); };

/** A clock whose timers only run when the test says so. */
function world(seed) {
  const r = rng(seed), q = []; let now = Date.UTC(2026, 11, 22, 6), k = 0;
  const w = {
    r, now: () => now,
    set(fn, ms) { const h = { at: now + ms, k: ++k, fn }; q.push(h); return h; },
    clear(h) { const i = q.indexOf(h); if (i >= 0) q.splice(i, 1); },
    async run(ms) {
      const end = now + ms;
      for (;;) {
        for (let i = 0; i < 6; i++) await null;
        let n = -1; for (let i = 0; i < q.length; i++) if (q[i].at <= end && (n < 0 || q[i].at < q[n].at || (q[i].at === q[n].at && q[i].k < q[n].k))) n = i;
        if (n < 0) break; const h = q.splice(n, 1)[0]; now = Math.max(now, h.at); h.fn();
      }
      now = end; for (let i = 0; i < 6; i++) await null;
    },
  };
  return w;
}
const denied = () => Object.assign(new Error("denied"), { code: "permission-denied" });
/** The account's copy, with the same checks as firestore.rules. */
function server(w) {
  const s = { doc: null, saves: 0, log: [], refusals: 0, open: true, lives: true, watchers: new Set(),
    save(d) {
      const o = s.doc, no = why => { s.refusals++; s.why = why; throw denied(); };
      if (!s.open || !s.lives) no("closed");
      if (byteLength(d.data) > SAVE.maxBytes) no("size");
      if (!d.ids.endsWith(":" + d.id) || d.ids.length > 600) no("ids");
      const e = { data: d.data, v: d.v, rev: d.rev, id: d.id, ids: d.ids, at: w.now() };
      if (!o) { if (d.rev !== 1 || !d.restart) no("first"); e.win = w.now(); e.n = 1; }
      else {
        if (d.rev !== o.rev + 1) no("rev"); if (w.now() < o.at + 3000) no("too soon");
        if (d.restart) { if (w.now() < o.win + DAY) no("window"); e.win = w.now(); e.n = 1; } else { if (o.n + 1 > SAVE.perDay) no("day limit"); e.win = o.win; e.n = o.n + 1; }
      }
      s.doc = e; s.saves++; s.log.push(w.now()); s.tell();
    },
    drop() { s.doc = null; s.tell(); },
    tell() { for (const f of [...s.watchers]) f(); } };
  return s;
}
/** One phone. What survives a closed app: the list, the record and the saves that were waiting to be sent. */
function phone(w, srv, name, opt = {}) {
  const P = { name, on: opt.on !== false, zone: opt.zone || 0, disk: { state: null, rec: null, queue: [] }, S: null, busy: false, counting: false, status: "", ask: null, gone: false, unsaved: [], truth: opt.truth };
  const lag = () => 20 + w.r.int(700), date = () => w.now() + P.zone;
  let alive = 0, listeners = new Set(), saveT = null;
  const roll = () => { turnDay(P.S, dayOf(date())); turnWeek(P.S, weekOf(date())); };
  const saveNow = () => { if (saveT) w.clear(saveT); saveT = null; P.disk.state = clone(P.S); for (const u of P.unsaved) u(); P.unsaved = []; if (P.sync) P.sync.changed(); };
  function cloud() {
    const life = alive, ok = () => life === alive;
    const emit = f => { const mine = P.disk.queue[P.disk.queue.length - 1]; if (mine) return f(Object.assign({}, mine.d), { pending: true, cache: !P.on }); f(srv.doc && clone(srv.doc), { pending: false, cache: !P.on }); };
    const refresh = () => { if (ok()) for (const f of [...listeners]) w.set(() => { if (ok() && listeners.has(f)) emit(f); }, lag()); };
    let sending = false;
    function pump() {                                                  // sends the waiting saves in order; an answer can get lost, and then the save is sent again
      if (sending || !P.on || !ok() || !P.disk.queue.length) return; sending = true; const j = P.disk.queue[0];
      w.set(() => {
        if (!ok()) return; if (!P.on) { sending = false; return; }
        let err = null; try { srv.save(j.d); } catch (e) { err = e; }
        if (opt.lossy && w.r() < opt.lossy) { sending = false; return w.set(() => { if (ok()) pump(); }, 1000 + lag()); }   // the answer is lost
        w.set(() => { if (!ok()) return; sending = false; if (!P.on) return; P.disk.queue.shift(); if (j.done) (err ? j.fail(err) : j.done()); refresh(); pump(); }, lag());
      }, lag());
    }
    P.net = () => { if (ok()) { pump(); refresh(); } };
    w.set(pump, lag());                                               // saves from before the app was closed go out first
    return {
      readState: () => new Promise((yes, no) => w.set(() => (!ok() ? 0 : !P.on ? no(Object.assign(new Error("offline"), { code: "unavailable" })) : !srv.open ? no(denied()) : yes(srv.doc && clone(srv.doc))), lag())),
      watchState(cb, fail) {
        const f = (d, m) => cb(d, m); listeners.add(f); const on = () => refresh(); srv.watchers.add(on);
        w.set(() => { if (!ok() || !listeners.has(f)) return; if (!srv.open && P.on) { listeners.delete(f); srv.watchers.delete(on); return fail(denied()); } emit(f); }, lag());
        return () => { listeners.delete(f); srv.watchers.delete(on); };
      },
      saveState: d => new Promise((done, fail) => { P.disk.queue.push({ d: clone(d), done, fail }); for (const f of [...listeners]) w.set(() => { if (ok() && listeners.has(f)) emit(f); }, 1); pump(); }),
      accountLives: async () => (P.on ? srv.lives : null),
    };
  }
  P.open = () => {
    alive++; listeners = new Set(); P.S = P.disk.state ? clone(P.disk.state) : opt.start || freshS(opt.born || Date.UTC(2026, 0, 1) + w.r.int(1e6)); P.busy = P.counting = false; P.unsaved = []; roll();
    P.sync = createSync({
      cloud: cloud(), rand: w.r, online: () => P.on, time: { now: () => w.now() + (opt.clock || 0), set: (f, ms) => { const life = alive; return w.set(() => { if (life === alive) f(); }, ms); }, clear: h => w.clear(h) },
      store: { load: () => P.disk.rec && clone(P.disk.rec), save: r => { P.disk.rec = r && clone(r); } },
      list: { read: () => { roll(); return pack(P.S); }, write: (x, ids, pref) => { roll(); unpack(P.S, x); if (pref) Object.assign(P.S, pref); saveNow(); }, clear: () => { P.S = freshS(w.now()); roll(); saveNow(); }, prefs: () => packPrefs(P.S), linked: () => new Set(),
        busy: () => P.busy || P.counting, counting: () => P.counting, persist: n => { P.S.sy = n; saveNow(); }, seq: () => P.S.sy, backup: () => {} },
      on: { status: s => { P.status = s; }, ask: q => { P.ask = q; }, gone: () => { P.gone = true; P.sync.stop(); } },
    });
  };
  P.signIn = o => P.sync.start(opt.uid || "u1", o);
  P.crash = () => { alive++; if (saveT) w.clear(saveT); saveT = null; P.unsaved = []; if (w.r() < 0.4) P.disk.queue = []; for (const j of P.disk.queue) j.done = j.fail = null; };   // what was not on the disk yet is gone; sometimes the waiting save too
  P.net2 = on => { P.on = on; if (on) { P.net && P.net(); P.sync.wake(); } };
  P.did = back => { if (back) P.unsaved.push(back); if (!saveT) { const life = alive; saveT = w.set(() => { if (life === alive) saveNow(); }, 400); } };
  P.do = (op, ...a) => { roll(); const x = OPS[op](P.S, ...a); P.did(); return x; };
  P.saveNow = saveNow; P.roll = roll; P.read = () => { roll(); return pack(P.S); };
  P.open(); return P;
}
const same = (a, b, m) => assert.deepEqual(JSON.parse(canon(a)), JSON.parse(canon(b)), m);
const total = (P, k) => (P.S.my.counts[k] || { t: 0 }).t;

test("a new account gets the phone's list, a second phone gets it too, and then nothing is saved any more", async () => {
  const w = world(1), srv = server(w), A = phone(w, srv, "A"), B = phone(w, srv, "B");
  A.do("add", "p1", "Father", "father"); A.do("zikr", "astagh", 33); A.S.lang = "ar"; A.signIn({ fresh: true }); await w.run(10e3); assert.equal(A.status, "saved");
  B.signIn(); await w.run(10e3); assert.equal(B.status, "saved"); same(A.read(), B.read()); assert.equal(B.S.lang, "ar", "a new phone gets the language back"); assert.equal(B.ask, null);
  const n = srv.saves; await w.run(5 * DAY); assert.equal(srv.saves, n, "five days without counting: no saves"); assert.equal(A.status, "saved");
});
test("two phones counting at the same time", async () => {
  const w = world(2), srv = server(w), A = phone(w, srv, "A"), B = phone(w, srv, "B");
  A.do("zikr", "astagh", 10); A.signIn({ fresh: true }); await w.run(20e3); B.signIn(); await w.run(20e3);
  for (let i = 0; i < 100; i++) { A.do("zikr", "astagh", 1); B.do("zikr", "astagh", 2); await w.run(700); }
  await w.run(60e3); assert.equal(total(A, "astagh"), 310); assert.equal(total(B, "astagh"), 310); assert.equal(A.S.my.counts.astagh.d, 310); assert.ok(srv.saves < 40, srv.saves + " saves");
});
test("someone who is counting is never interrupted, and their counts are saved about once a minute", async () => {
  const w = world(3), srv = server(w), A = phone(w, srv, "A"), B = phone(w, srv, "B");
  A.do("zikr", "astagh", 1); A.signIn({ fresh: true }); await w.run(20e3); B.signIn(); await w.run(20e3); const n = srv.saves;
  A.counting = true; for (let i = 0; i < 600; i++) { A.do("zikr", "astagh", 1); await w.run(1000); }
  assert.ok(srv.saves - n >= 8 && srv.saves - n <= 12, srv.saves - n + " saves in ten minutes");
  B.do("add", "p9", "Aunt", "aunt"); await w.run(20e3); assert.equal(A.S.people.length, 0, "not while counting");
  A.counting = false; A.sync.tick(); await w.run(30e3); assert.equal(A.S.people.length, 1); assert.equal(total(B, "astagh"), 601); same(A.read(), B.read());
});
test("counting without a connection, closing the app, and coming back", async () => {
  const w = world(4), srv = server(w), A = phone(w, srv, "A"), B = phone(w, srv, "B");
  A.signIn({ fresh: true }); await w.run(20e3); B.signIn(); await w.run(20e3);
  A.net2(false); A.do("zikr", "astagh", 50); await w.run(20e3); assert.equal(A.status, "offline"); A.crash(); A.open(); A.signIn(); B.do("zikr", "astagh", 5); await w.run(HOUR);
  A.do("zikr", "astagh", 1); await w.run(1000); A.net2(true); await w.run(60e3); assert.equal(total(A, "astagh"), 56); same(A.read(), B.read());
});
test("a save whose answer got lost is not counted twice", async () => {
  for (let seed = 1; seed <= 60; seed++) {
    const w = world(seed), srv = server(w), A = phone(w, srv, "A", { lossy: 0.6 }), B = phone(w, srv, "B", { lossy: 0.6 });
    A.signIn({ fresh: true }); await w.run(60e3); B.signIn(); await w.run(60e3); let sum = 0;
    for (let i = 0; i < 12; i++) { const n = 1 + w.r.int(9); w.r.pick([A, B]).do("zikr", "astagh", n); sum += n; await w.run(w.r.int(15e3)); if (w.r() < 0.3) { const P = w.r.pick([A, B]); P.saveNow(); P.crash(); await w.run(w.r.int(5e3)); P.open(); P.signIn(); } }
    await w.run(3 * HOUR); assert.equal(total(A, "astagh"), sum, "seed " + seed); assert.equal(total(B, "astagh"), sum, "seed " + seed);
  }
});
test("two phones on different dates do not save in circles around midnight", async () => {
  const w = world(6), srv = server(w), A = phone(w, srv, "Dubai", { zone: 4 * HOUR }), B = phone(w, srv, "London");
  A.do("zikr", "astagh", 3); A.signIn({ fresh: true }); await w.run(20e3); B.signIn(); await w.run(20e3);
  await w.run(14 * HOUR); const n = srv.saves; assert.notEqual(A.read() && A.S.day, B.read() && B.S.day, "it is already tomorrow in Dubai");
  await w.run(1 * HOUR); assert.equal(srv.saves, n, "no saves by themselves");
  A.do("zikr", "astagh", 4); B.do("zikr", "astagh", 5); await w.run(HOUR); assert.ok(srv.saves - n <= 4); assert.equal(A.S.my.counts.astagh.d, 4); assert.equal(B.S.my.counts.astagh.d, 8); assert.equal(total(A, "astagh"), 12); assert.equal(total(B, "astagh"), 12);
  await w.run(6 * HOUR); B.roll(); A.roll(); assert.equal(B.S.my.counts.astagh.d, 4, "London's new day already has Dubai's four"); same(A.read(), B.read());
});
test("a very busy day stays under the limit, and everything is saved in the end", async () => {
  const w = world(7), srv = server(w), P = ["A", "B", "C"].map(n => phone(w, srv, n)); P[0].signIn({ fresh: true }); await w.run(20e3); for (const x of P.slice(1)) { x.signIn(); await w.run(20e3); }
  let sum = 0; for (let i = 0; i < 24 * 60; i++) { for (const x of P) { x.do("zikr", "astagh", 1); sum++; } await w.run(60e3); }
  const t0 = srv.log[0]; assert.ok(srv.log.filter(t => t < t0 + DAY).length <= SAVE.perDay, "saves " + srv.log.length); assert.ok(srv.refusals < 60, srv.refusals + " refused, " + srv.why);
  await w.run(26 * HOUR); for (const x of P) { assert.equal(total(x, "astagh"), sum); assert.equal(x.status, "saved"); }
});
test("the limit for one day: the phone says so, keeps counting, and saves the next day", async () => {
  const w = world(8), srv = server(w), A = phone(w, srv, "A"); A.do("zikr", "astagh", 1); A.signIn({ fresh: true }); await w.run(20e3);
  srv.doc.n = SAVE.perDay; srv.tell(); await w.run(5e3); A.crash(); A.open(); A.signIn(); await w.run(5e3); A.do("zikr", "astagh", 9); await w.run(60e3); assert.equal(A.status, "limit"); const n = srv.saves, r = srv.refusals; await w.run(20 * HOUR); assert.equal(srv.saves, n); assert.equal(srv.refusals, r, "it does not even try");
  await w.run(5 * HOUR); assert.equal(srv.saves, n + 1); assert.equal(A.status, "saved");
});
test("a phone whose clock is wrong still saves", async () => {
  for (const clock of [-3 * DAY, 2 * HOUR, 3 * DAY]) { const w = world(9), srv = server(w), A = phone(w, srv, "A", { clock }); A.do("zikr", "astagh", 1); A.signIn({ fresh: true }); await w.run(20e3); for (let i = 0; i < 30; i++) { A.do("zikr", "astagh", 1); await w.run(HOUR); } await w.run(HOUR); assert.equal(A.status, "saved", "clock " + clock); assert.equal(clean(JSON.parse(srv.doc.data)).t.astagh, 31); assert.ok(srv.refusals < 5, srv.refusals + " " + srv.why); }
});
test("deleting the account while a second phone is open: nothing is left or saved again", async () => {
  const w = world(10), srv = server(w), A = phone(w, srv, "A"), B = phone(w, srv, "B"); A.do("add", "p1", "Father"); A.signIn({ fresh: true }); await w.run(20e3); B.signIn(); await w.run(20e3);
  B.do("zikr", "astagh", 5); A.sync.stop(); srv.drop(); await w.run(700); srv.lives = false; A.sync.forget(); await w.run(HOUR); assert.equal(srv.doc, null); assert.ok(B.gone); assert.equal(total(B, "astagh"), 5); assert.equal(B.S.people.length, 1);
});
test("the copy is gone but the account is not: the list goes up again, once", async () => {
  const w = world(11), srv = server(w), A = phone(w, srv, "A"), B = phone(w, srv, "B"); A.do("zikr", "astagh", 40); A.signIn({ fresh: true }); await w.run(20e3); B.signIn(); await w.run(20e3);
  srv.drop(); A.do("zikr", "astagh", 2); await w.run(HOUR); assert.ok(srv.doc); for (const P of [A, B]) { assert.equal(total(P, "astagh"), 42); assert.equal(P.status, "saved"); }
});
test("both have a list: the person is asked, and each answer does what it says", async () => {
  for (const how of ["both", "acct", "phone"]) {
    const w = world(12), srv = server(w), A = phone(w, srv, "A", { born: 1e12 }), B = phone(w, srv, "B", { born: 2e12 });
    A.do("add", "a1", "Father", "father"); A.do("read", "a1", 10); A.signIn({ fresh: true }); await w.run(20e3); B.do("add", "b1", "Father", "father"); B.do("read", "b1", 5); B.do("add", "b2", "Aunt", "aunt"); B.signIn(); await w.run(20e3);
    assert.equal(B.ask.kind, "both"); B.do("read", "b1", 1); await w.run(HOUR); B.sync.choose(how); await w.run(HOUR); same(A.read(), B.read(), how);
    const names = A.S.people.map(p => p.en + p.total).sort(); assert.deepEqual(names, { both: ["Aunt0", "Father16"], acct: ["Father10"], phone: ["Aunt0", "Father6"] }[how]); assert.equal(B.status, "saved");
  }
});
test("a phone that was set up from another phone's backup continues without a question and without double counts", async () => {
  const w = world(13), srv = server(w), A = phone(w, srv, "A"); A.do("zikr", "astagh", 20); A.do("add", "p1", "Father"); A.signIn({ fresh: true }); await w.run(20e3);
  const B = phone(w, srv, "B"); B.disk = clone(Object.assign({}, A.disk, { queue: [] })); B.open(); A.do("zikr", "astagh", 3); B.do("zikr", "astagh", 4); B.signIn(); await w.run(HOUR); assert.equal(B.ask, null); for (const P of [A, B]) assert.equal(total(P, "astagh"), 27);
  const C = phone(w, srv, "C"); C.disk = { state: clone(A.disk.state), rec: null, queue: [] }; C.open(); C.signIn(); await w.run(HOUR); assert.equal(C.ask, null); assert.equal(total(C, "astagh"), 27, "the record was lost: the higher number, not the sum");
  A.crash(); A.disk.rec.n += 7; A.open(); A.signIn(); await w.run(HOUR); assert.equal(total(A, "astagh"), 27);
});
test("another person signs in on this phone", async () => {
  for (const how of ["keep", "empty"]) {
    const w = world(14), one = server(w), two = server(w), A = phone(w, one, "A"); A.do("add", "p1", "Father"); A.signIn({ fresh: true }); await w.run(20e3); A.sync.stop();
    const B = phone(w, two, "B", { uid: "u2" }); B.disk = clone(Object.assign({}, A.disk, { queue: [] })); B.open(); B.signIn({ fresh: true }); await w.run(20e3); assert.equal(B.ask.kind, "other"); assert.equal(two.doc, null, "nothing goes up before the answer");
    B.sync.choose(how); await w.run(60e3); assert.equal(B.S.people.length, how === "keep" ? 1 : 0); assert.equal(clean(JSON.parse(two.doc.data)).people.length, how === "keep" ? 1 : 0); assert.equal(clean(JSON.parse(one.doc.data)).people.length, 1);
  }
});
test("signing out and in again goes on where it was", async () => {
  const w = world(15), srv = server(w), A = phone(w, srv, "A"); A.do("zikr", "astagh", 5); A.signIn({ fresh: true }); await w.run(20e3); A.sync.stop(); A.do("zikr", "astagh", 5); await w.run(HOUR); A.signIn(); await w.run(60e3); assert.equal(A.ask, null); assert.equal(clean(JSON.parse(srv.doc.data)).t.astagh, 10);
});
test("a list saved by a newer version of the app is never written over", async () => {
  const w = world(16), srv = server(w), A = phone(w, srv, "A"); A.signIn({ fresh: true }); await w.run(20e3); srv.doc = Object.assign(clone(srv.doc), { v: LIST_V + 1, rev: srv.doc.rev + 1, id: "new", ids: "x:new" }); srv.tell(); const n = srv.saves; A.do("zikr", "astagh", 5); await w.run(HOUR); assert.equal(A.status, "update"); assert.equal(srv.saves, n); assert.equal(total(A, "astagh"), 5);
});
test("a list that is too large says so and is not sent", async () => {
  const w = world(17), srv = server(w), A = phone(w, srv, "A"); A.signIn({ fresh: true }); await w.run(20e3); const n = srv.saves; A.do("add", "p1", "Father"); A.do("priv", "p1", "v1", "د".repeat(260000)); await w.run(HOUR); assert.equal(A.status, "big"); assert.equal(srv.saves, n); assert.equal(srv.refusals, 0);
  A.S.people[0].priv = []; A.did(); await w.run(HOUR); assert.equal(A.status, "saved");
});
test("the server refuses everything (for example, the rules are not published yet): slow retries, no storm", async () => {
  const w = world(18), srv = server(w); let reads = 0; srv.open = false; const A = phone(w, srv, "A"); A.do("zikr", "astagh", 1); A.signIn({ fresh: true }); await w.run(2 * HOUR); assert.equal(A.status, "error"); assert.ok(srv.refusals + reads < 20, String(srv.refusals)); srv.open = true; await w.run(HOUR); assert.equal(A.status, "saved");
});
test("a week of random use on three phones: 120 rounds", async () => {
  for (let seed = 1; seed <= 120; seed++) {
    const w = world(1000 + seed), srv = server(w), r = w.r, truth = { t: 0, zikr: 0, ameen: 0, people: {}, names: {}, gone: new Set() };
    const P = ["A", "B", "C"].map((n, i) => phone(w, srv, n, { lossy: r.pick([0, 0.2]), zone: r.pick([0, 0, 4, 5, -8]) * HOUR })); const at = "seed " + seed;
    P[0].signIn({ fresh: true }); await w.run(30e3); for (const x of P.slice(1)) { x.signIn(); await w.run(30e3); }
    for (let i = 0; i < 90; i++) {
      const x = r.pick(P), n = 1 + r.int(20); x.roll();
      switch (r.int(12)) {
        case 0: case 1: case 2: OPS.zikr(x.S, "astagh", n); x.did(() => { truth.t += n; truth.zikr += n; }); break;
        case 3: { const id = newId("p"); OPS.add(x.S, id, id); x.did(() => { truth.people[id] = 0; }); break; }
        case 4: case 5: if (x.S.people.length) { const id = r.pick(x.S.people).id; OPS.read(x.S, id, n); x.did(() => { truth.people[id] += n; truth.zikr += n; }); } break;
        case 6: if (x.S.people.length) { const id = r.pick(x.S.people).id; OPS.dua(x.S, id); x.did(() => { truth.ameen++; }); } break;
        case 7: x.net2(!x.on); break;
        case 8: x.crash(); await w.run(r.int(8e3)); x.open(); x.signIn(); break;
        case 9: x.counting = !x.counting; if (!x.counting) x.sync.tick(); break;
        case 10: x.saveNow(); x.sync.background(); break;
        case 11: await w.run(r.int(9 * HOUR)); break;
      }
      await w.run(r.pick([50, 500, 4000, 15e3, 90e3]));
    }
    for (const x of P) { x.counting = x.busy = false; x.net2(true); x.sync.tick(); } await w.run(6 * HOUR);
    for (const x of P) {
      assert.equal(x.status, "saved", at); same(x.read(), P[0].read(), at);
      assert.equal(total(x, "astagh"), truth.t, at); assert.equal(x.S.myZikr, truth.zikr, at); assert.equal(x.S.myAmeen, truth.ameen, at);
      assert.deepEqual(Object.fromEntries(x.S.people.map(p => [p.id, p.total]).sort()), Object.fromEntries(Object.entries(truth.people).sort()), at);
    }
    const n = srv.saves; await w.run(2 * DAY); assert.equal(srv.saves, n, at + ": quiet phones do not save"); assert.ok(srv.saves < 220, at + ": " + srv.saves);
  }
});
test("the time between saves", () => { assert.equal(gapFor(0), 10e3); assert.equal(gapFor(0, true), 60e3); assert.equal(gapFor(5, true, true), 4e3); assert.equal(gapFor(350), 18e5); let t = 0, n = 0; while (t < DAY) t += gapFor(n++); assert.ok(n < SAVE.perDay, "one phone alone can never reach the limit: " + n); });
