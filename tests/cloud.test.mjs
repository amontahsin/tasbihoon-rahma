// The cloud layer (src/cloud.mjs) and the saving engine (src/sync.mjs) against the real Firebase code and the emulators, with several people on several "phones".
// Run with the Auth and Firestore emulators: npm run test:cloud
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createCloud, LIMITS } from "../src/cloud.mjs";
import { createSync } from "../src/sync.mjs";
import { pack, unpack, packPrefs } from "../src/list.mjs";
import { freshS, OPS } from "./helpers.mjs";

const cfg = {
  firebase: { apiKey: "demo-key", projectId: "demo-tasbihoon", authDomain: "demo-tasbihoon.firebaseapp.com", appId: "demo" },
  emulator: { auth: "http://127.0.0.1:9099", firestoreHost: "127.0.0.1", firestorePort: 8080 },
};
const run = Date.now().toString(36);
const mail = who => `${who}-${run}@example.com`;
const opened = [];
const phone = name => { const c = createCloud(cfg, { memory: true, name: name + "-" + run }); opened.push(c); return c; };
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 6000) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error("timed out: " + fn); await wait(40); } }
const code = c => e => e.code === c || (e.code + " is not " + c, false);
/* what the server has, read past the rules */
async function raw(path) {
  const r = await fetch(`http://127.0.0.1:8080/v1/projects/demo-tasbihoon/databases/(default)/documents/${path}`, { headers: { Authorization: "Bearer owner" } });
  return r.status === 404 ? null : r.json();
}
async function person(name) { const c = phone(name); await c.signUp(mail(name), "pass-" + name + "-1", name[0].toUpperCase() + name.slice(1)); return c; }

let alice, bob, carol;
before(async () => { [alice, bob, carol] = await Promise.all(["alice", "bob", "carol"].map(person)); });
after(async () => { await Promise.all(opened.map(c => c.close().catch(() => {}))); });

test("sign in, out and back in; a wrong password is refused", async () => {
  const a2 = phone("alice2");
  await assert.rejects(a2.signIn(mail("alice"), "wrong-pass"), e => /invalid-credential|wrong-password/.test(e.code));
  const me = await a2.signIn(mail("alice"), "pass-alice-1"); assert.equal(me.name, "Alice"); assert.equal(me.uid, alice.user().uid); assert.equal(me.guest, false); assert.equal(me.verified, false);
  assert.equal(await a2.accountLives(), true); await a2.signOut(); assert.equal(a2.user(), null); assert.equal(await a2.accountLives(), false);
});

/* a phone with a list and the saving engine, as the app sets it up */
function withList(cloud, S = freshS()) {
  const mem = { rec: null }, P = { S, status: "", ask: null, gone: false, busy: false };
  P.sync = createSync({ cloud, online: () => true, time: { now: Date.now, set: (f, ms) => setTimeout(f, ms), clear: clearTimeout },
    store: { load: () => mem.rec, save: r => { mem.rec = r && JSON.parse(JSON.stringify(r)); } },
    list: { read: () => pack(S), write: (x, ids, pref) => { unpack(S, x); if (pref) Object.assign(S, pref); }, clear() {}, prefs: () => packPrefs(S), linked: () => new Set(), busy: () => P.busy, counting: () => false, persist: n => { S.sy = n; }, seq: () => S.sy, backup() {} },
    on: { status: s => { P.status = s; }, ask: q => { P.ask = q; }, gone: () => { P.gone = true; P.sync.stop(); } } });
  P.do = (op, ...a) => { OPS[op](S, ...a); P.sync.changed(); };
  P.count = () => (S.my.counts.astagh || { t: 0 }).t; return P;
}
test("two phones of one account: the list follows, counts made at the same time add up, and nobody else can read it", async () => {
  const one = await person("dina"), two = phone("dina2"); await two.signIn(mail("dina"), "pass-dina-1");
  const A = withList(one), B = withList(two); A.do("add", "p1", "Father", "father"); A.do("priv", "p1", "v1", "a private dua"); A.do("zikr", "astagh", 10); A.S.lang = "ar";
  A.sync.start(one.user().uid, { fresh: true }); await until(() => A.status === "saved"); B.sync.start(two.user().uid); await until(() => B.S.people.length === 1); assert.equal(B.S.people[0].priv[0].text, "a private dua"); assert.equal(B.S.lang, "ar"); assert.equal(B.count(), 10);
  A.do("zikr", "astagh", 5); B.do("zikr", "astagh", 7); await until(() => A.count() === 22 && B.count() === 22 && A.status === "saved" && B.status === "saved", 40000);
  await assert.rejects(bob.saveState({ v: 2, data: "{}", rev: 9, id: "x", ids: "a:x" }), code("permission-denied")); assert.equal(await bob.readState(), null);
  A.sync.stop(); B.sync.stop();
});
test("deleting the account on one phone: the other phone signs out, keeps its list, and nothing is left online", async () => {
  const one = await person("elif"), two = phone("elif2"); await two.signIn(mail("elif"), "pass-elif-1"); const id = one.user().uid;
  const A = withList(one), B = withList(two); A.do("add", "p1", "Father", "father"); A.sync.start(id, { fresh: true }); await until(() => A.status === "saved"); B.sync.start(id); await until(() => B.S.people.length === 1 && B.status === "saved");
  await one.createCircle("Elif's", "Elif"); A.sync.stop(); await one.deleteAccount("pass-elif-1"); assert.equal(one.user(), null);
  B.do("zikr", "astagh", 3); await until(() => B.gone, 40000); await wait(500);
  assert.equal(await raw(`users/${id}/private/state`), null); assert.equal(await raw(`circles/${id}_1`), null); assert.equal(B.S.people.length, 1); assert.equal(B.count(), 3);
  await assert.rejects(phone("elif3").signIn(mail("elif"), "pass-elif-1"), e => /user-not-found|invalid-credential/.test(e.code));
});

let cid, key, invite;
const circles = c => { const box = { list: [] }; box.stop = c.watchCircles(l => { box.list = l; }); return box; };
const people = (c, id) => { const box = { list: [] }; box.stop = c.watchPeople(id, l => { box.list = l; }); return box; };
test("start a family, look up its code, join", async () => {
  const r = await alice.createCircle("Khan family", "Alice"); cid = r.id; invite = r.code; assert.match(invite, /^\d{8}$/); assert.equal(cid, alice.user().uid + "_1");
  const look = await bob.lookupCode(invite.slice(0, 4) + " " + invite.slice(4)); assert.deepEqual([look.cid, look.name, look.who], [cid, "Khan family", "Alice"]); assert.ok(Math.abs(look.until - Date.now() - 14 * 864e5) < 60000);
  await assert.rejects(bob.lookupCode("123"), code("tr/bad-code")); await assert.rejects(bob.lookupCode("00000000"), code("tr/bad-code"));
  assert.equal(await bob.joinCircle(invite, "Bob"), cid); assert.equal(await bob.joinCircle(invite, "Bob"), cid, "twice is harmless");
  const c = circles(bob); await until(() => c.list.length === 1); assert.deepEqual(c.list[0].memberIds, [alice.user().uid, bob.user().uid]); assert.equal(c.list[0].members[bob.user().uid].name, "Bob"); assert.ok(c.list[0].codeUntil > Date.now()); c.stop();
});
test("ten codes in an hour, then a clear message", async () => {
  const c = await person("curious"); for (let i = 0; i < LIMITS.triesPerHour; i++) await assert.rejects(c.lookupCode(String(10000000 + i)), code("tr/bad-code"));
  await assert.rejects(c.lookupCode("10000099"), code("tr/too-many-tries")); await assert.rejects(c.joinCircle(invite, "C"), code("tr/too-many-tries")); await assert.rejects(c.lookupCode("10000009").then(() => {}, e => { throw e; }), code("tr/bad-code"), "the last one can be tried again");
});
test("a guest joins with only a name, reads, and keeps their place after adding an email", async () => {
  const g = phone("guest"); const me = await g.guestIn("Khala Nasreen"); assert.equal(me.guest, true); assert.equal(me.name, "Khala Nasreen");
  assert.equal(await g.joinCircle(invite, "Khala Nasreen"), cid); const c = circles(alice); await until(() => c.list[0] && c.list[0].members[me.uid]); assert.equal(c.list[0].members[me.uid].g, true);
  await assert.rejects(g.createCircle("Mine", "G"), code("permission-denied")); await assert.rejects(g.newCode(cid), code("permission-denied")); await assert.rejects(g.saveState({ v: 2, data: "{}", rev: 1, id: "x", ids: "a:x", restart: true }), code("permission-denied"));
  await g.setName("Nasreen"); await until(() => c.list[0].members[me.uid].name === "Nasreen");
  const now = await g.addEmail(mail("nasreen"), "pass-nasreen-1"); assert.equal(now.uid, me.uid); assert.equal(now.guest, false); circles(g); await until(() => !c.list[0].members[me.uid].g); await g.saveState({ v: 2, data: "{}", rev: 1, id: "x", ids: "a:x", restart: true });
  await assert.rejects(phone("guest2").guestIn("x").then(() => opened[opened.length - 1].addEmail(mail("alice"), "whatever-1")), e => /email-already-in-use/.test(e.code));
  await g.deleteAccount("pass-nasreen-1"); await until(() => !c.list[0].members[me.uid]); c.stop();
});
test("share a loved one: without how you are related and without your private duas; everyone's reading adds up", async () => {
  await bob.joinCircle(invite, "Bob"); const seen = people(bob, cid), own = people(alice, cid);
  const r = alice.sharePerson(cid, { id: "p1", en: "Abdul Hameed", ar: "عبد الحميد", rel: "father", g: "m", death: { prec: "day", cal: "g", y: 2024, m: 3, d: 12 }, burial: "asr", total: 4210, priv: [{ text: "private" }] }); key = r.id; await r.done;
  const p = await until(() => seen.list[0]); assert.equal(p.id, key); assert.equal(p.en, "Abdul Hameed"); assert.equal(p.total, 0); for (const k of ["rel", "priv"]) assert.equal(p[k], undefined); assert.ok(!/father|private/.test(JSON.stringify(await raw(`circles/${cid}/people`))));
  await bob.addReading(cid, key, 33, 1); await alice.addReading(cid, key, 100, 0); await until(() => seen.list[0].total === 133); assert.equal(seen.list[0].duas, 1); assert.equal(seen.list[0].readers[bob.user().uid], 34);
  await assert.rejects(bob.editPerson(cid, key, { en: "Not his to change" }), code("permission-denied")); await alice.editPerson(cid, key, { en: "Abdul Hameed Khan", g: "m", death: null }); await until(() => seen.list[0].en === "Abdul Hameed Khan");
  assert.equal(seen.list[0].death, undefined, "a cleared date is gone"); assert.equal(seen.list[0].burial, undefined); assert.equal(seen.list[0].ar, undefined); await assert.rejects(carol.addReading(cid, key, 5, 0), code("tr/not-shared"));
  seen.stop(); own.stop();
});
test("the shared list has 60 places, also when two people share at the same moment", async () => {
  const a = await person("full"), b = await person("full2"); const f = await a.createCircle("Full", "A"); await b.joinCircle(f.code, "B"); const pa = people(a, f.id), pb = people(b, f.id);
  const jobs = []; for (let i = 0; i < 30; i++) { jobs.push(a.sharePerson(f.id, { en: "A" + i }).done, b.sharePerson(f.id, { en: "B" + i }).done); } const res = await Promise.allSettled(jobs); const lost = res.filter(x => x.status === "rejected").length;
  await until(() => pa.list.length === 60 - lost && pb.list.length === 60 - lost); assert.equal(new Set(pa.list.map(p => p.id)).size, 60 - lost, "nobody is there twice"); while (pa.list.length < 60) { await a.sharePerson(f.id, { en: "more" }).done; await wait(60); }
  await assert.rejects(async () => a.sharePerson(f.id, { en: "one too many" }).done, code("tr/people-full")); await a.unsharePerson(f.id, pa.list[0].id); await until(() => pa.list.length === 59); await a.sharePerson(f.id, { en: "fits again" }).done; pa.stop(); pb.stop();
  await b.leaveCircle(f.id); await a.leaveCircle(f.id); assert.equal(await raw(`circles/${f.id}`), null); assert.equal((await raw(`circles/${f.id}/people`)).documents, undefined, "nothing is left behind"); assert.equal(await raw(`invites/${f.code}`), null);
});
test("the owner removes someone; the old code stops in the same moment; a new one works", async () => {
  await carol.joinCircle(invite, "Carol"); const fresh = await alice.removeMember(cid, carol.user().uid); assert.notEqual(fresh, invite); assert.equal(await raw(`invites/${invite}`), null);
  await assert.rejects(carol.joinCircle(invite, "Carol"), code("tr/bad-code")); assert.equal(await carol.joinCircle(fresh, "Carol"), cid);
  const byBob = await bob.newCode(cid); await assert.rejects(carol.lookupCode(fresh), code("tr/bad-code")); assert.equal((await carol.lookupCode(byBob)).cid, cid); invite = byBob;
  await alice.renameCircle(cid, "Our family"); assert.equal((await carol.lookupCode(invite)).name, "Our family"); await assert.rejects(bob.renameCircle(cid, "x"), code("permission-denied"));
});
test("five families for each account; a place is free again after the family is gone", async () => {
  const f = await person("founder"); const ids = []; for (let i = 0; i < LIMITS.families; i++) ids.push((await f.createCircle("Family " + i, "F")).id); assert.equal(new Set(ids).size, 5);
  await assert.rejects(f.createCircle("Number six", "F"), code("tr/too-many-families")); await f.leaveCircle(ids[2]); assert.equal((await f.createCircle("Again", "F")).id, ids[2]);
});
test("the owner leaves: the family passes to whoever joined first and has an account", async () => {
  const g = phone("guest3"); await g.guestIn("Guest"); const o = await person("owner"), m = await person("member"); const f = await o.createCircle("Handover", "O"); await g.joinCircle(f.code, "Guest"); await m.joinCircle(f.code, "M");
  const s = o.sharePerson(f.id, { en: "Nana" }); await s.done; await o.leaveCircle(f.id); const c = circles(m); await until(() => c.list[0] && !c.list[0].memberIds.includes(o.user().uid)); assert.equal(c.list[0].owner, m.user().uid);
  const pm = people(m, f.id); await until(() => pm.list.length === 1); await m.editPerson(f.id, s.id, { en: "Nani" }); await m.removeMember(f.id, g.user().uid); await until(() => c.list[0].memberIds.length === 1); c.stop(); pm.stop();
  await o.createCircle("Another", "O"); await g.signOut();
});
test("signing out wipes what was kept on the phone", async () => { await bob.signOut(); assert.equal(bob.user(), null); });
