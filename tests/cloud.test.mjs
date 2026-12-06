// The app's cloud layer (src/cloud.mjs) against the Auth and Firestore emulators, with three people on three "phones".
//   npx firebase emulators:exec --project demo-tasbihoon --only auth,firestore "node --test tests/cloud.test.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createCloud } from "../src/cloud.mjs";

const cfg = {
  firebase: { apiKey: "demo-key", projectId: "demo-tasbihoon", authDomain: "demo-tasbihoon.firebaseapp.com", appId: "demo" },
  emulator: { auth: "http://127.0.0.1:9099", firestoreHost: "127.0.0.1", firestorePort: 8080 },
};
const run = Date.now().toString(36);
const mail = who => `${who}-${run}@example.com`;
const phone = name => { const c = createCloud(cfg, { memory: true, name }); opened.push(c); return c; };
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 4000) {
  const end = Date.now() + ms;
  for (;;) { const v = fn(); if (v) return v; if (Date.now() > end) throw new Error("timed out"); await wait(40); }
}

let alice, bob, carol;
const opened = [];
after(async () => { await Promise.all(opened.map(c => c.close().catch(() => {}))); });
before(async () => {
  alice = phone("alice"); bob = phone("bob"); carol = phone("carol");
  await alice.signUp(mail("alice"), "pass-alice-1", "Alice");
  await bob.signUp(mail("bob"), "pass-bob-1", "Bob");
  await carol.signUp(mail("carol"), "pass-carol-1", "Carol");
});

test("sign in, out and back in; wrong password is refused", async () => {
  const a2 = phone("alice-2nd-phone");
  await assert.rejects(a2.signIn(mail("alice"), "wrong-pass"), e => /invalid-credential|wrong-password/.test(e.code));
  const me = await a2.signIn(mail("alice"), "pass-alice-1");
  assert.equal(me.name, "Alice");
  assert.equal(me.uid, alice.user().uid);
  await a2.signOut();
  assert.equal(a2.user(), null);
});

test("your own data goes to your other phone, and to nobody else", async () => {
  const a2 = phone("alice-sync");
  await a2.signIn(mail("alice"), "pass-alice-1");
  const seen = [];
  const stop = a2.watchState(s => seen.push(s));
  await alice.putState(JSON.stringify({ v: 27, s: { people: [{ id: "p1", en: "Abdul Hameed" }] } }), 1, "phone-a");
  const got = await until(() => seen.find(s => s && s.rev === 1));
  assert.equal(got.dev, "phone-a");
  assert.equal(JSON.parse(got.data).s.people[0].en, "Abdul Hameed");
  stop();
  assert.equal((await bob.getState()), null);                 // bob has his own, empty
  await a2.signOut();
});

let cid, code;
test("make a family and an invite code", async () => {
  const r = await alice.createCircle("Tanveer family", "Alice");
  cid = r.id; code = r.code;
  assert.match(code, /^\d{8}$/);
  const look = await carol.lookupCode(code.slice(0, 4) + " " + code.slice(4));
  assert.deepEqual([look.cid, look.name, look.who], [cid, "Tanveer family", "Alice"]);
  await assert.rejects(carol.lookupCode("123"), e => e.code === "tr/bad-code");
  await assert.rejects(carol.lookupCode("00000000"), e => e.code === "tr/bad-code" || e.code === "permission-denied");
});

test("join with the code, see the family and its loved ones", async () => {
  assert.equal(await bob.joinCircle(code, "Bob"), cid);
  assert.equal(await bob.joinCircle(code, "Bob"), cid);       // twice is harmless
  let circles = [];
  const stop = bob.watchCircles(cs => { circles = cs; });
  await until(() => circles.length === 1);
  assert.deepEqual(circles[0].memberIds, [alice.user().uid, bob.user().uid]);
  assert.equal(circles[0].members[bob.user().uid].name, "Bob");
  stop();
});

let pid;
test("share a loved one; everyone's reading adds up; nobody can take it down", async () => {
  const r = alice.sharePerson(cid, { id: "p1", en: "Abdul Hameed", ar: "عبد الحميد", rel: "father", g: "m", death: { prec: "day", cal: "g", y: 2024, m: 3, d: 12 }, burial: "asr", total: 4210, priv: [{ text: "private" }] });
  pid = r.id; await r.done;
  let people = [];
  const stop = bob.watchPeople(cid, ps => { people = ps; });
  await until(() => people.length === 1);
  const p = people[0];
  assert.equal(p.en, "Abdul Hameed");
  assert.equal(p.total, 0);                                      // alice's own count stays hers
  assert.equal(p.priv, undefined);                               // private duas never leave the phone
  await bob.addReading(cid, pid, 33, 1);
  await alice.addReading(cid, pid, 100, 0);
  await until(() => people[0] && people[0].total === 133);
  assert.equal(people[0].duas, 1);
  assert.equal(people[0].readers[bob.user().uid], 34);
  assert.equal(people[0].readers[alice.user().uid], 100);
  await assert.rejects(bob.editPerson(cid, { id: pid, en: "Not his to change" }), e => e.code === "permission-denied");
  await alice.editPerson(cid, { id: pid, en: "Abdul Hameed Tanveer", rel: "father", g: "m", death: null });
  await until(() => people[0] && people[0].en === "Abdul Hameed Tanveer");
  await assert.rejects(carol.addReading(cid, pid, 5, 0), e => e.code === "permission-denied");
  stop();
});

test("the owner removes someone; the old code stops working; a new one does", async () => {
  await carol.joinCircle(code, "Carol");
  const fresh = await alice.removeMember(cid, carol.user().uid);
  assert.notEqual(fresh, code);
  await assert.rejects(carol.joinCircle(code, "Carol"), e => e.code === "tr/bad-code" || e.code === "permission-denied");
  assert.equal(await carol.joinCircle(fresh, "Carol"), cid);
  // any member can make a new code
  const byBob = await bob.newCode(cid);
  await assert.rejects(carol.lookupCode(fresh), e => e.code === "tr/bad-code");
  assert.equal((await carol.lookupCode(byBob)).cid, cid);
  code = byBob;
});

test("names: you change your own everywhere", async () => {
  await bob.setName("Bilal");
  let circles = [];
  const stop = carol.watchCircles(cs => { circles = cs; });
  await until(() => circles[0] && circles[0].members[bob.user().uid].name === "Bilal");
  stop();
  assert.equal(bob.user().name, "Bilal");
});

test("the owner leaves: the family passes to whoever joined first", async () => {
  await alice.leaveCircle(cid);
  let circles = [];
  const stop = bob.watchCircles(cs => { circles = cs; });
  await until(() => circles[0] && !circles[0].memberIds.includes(alice.user().uid));
  assert.equal(circles[0].owner, bob.user().uid);
  stop();
  // alice's shared loved one stays with the family, and the new owner may edit it
  await bob.editPerson(cid, { id: pid, en: "Abdul Hameed", rel: "father", g: "m", death: null });
});

test("deleting an account: leaves every family, removes your data, then the account", async () => {
  await carol.putState("{}", 1, "phone-c");
  const solo = await carol.createCircle("Carol's own", "Carol");
  await carol.deleteAccount("pass-carol-1");
  assert.equal(carol.user(), null);
  let circles = [];
  const stop = bob.watchCircles(cs => { circles = cs; });
  await until(() => circles[0] && !circles[0].memberIds.includes("x") && circles[0].memberIds.length === 1);
  assert.deepEqual(circles[0].memberIds, [bob.user().uid]);
  stop();
  await assert.rejects(carol.signIn(mail("carol"), "pass-carol-1"), e => /user-not-found|invalid-credential/.test(e.code));
  // her own family was deleted with her; bob cannot see it either way
  await assert.rejects(bob.lookupCode(solo.code), e => e.code === "tr/bad-code");
});

test("signing out wipes the family data kept on the phone", async () => {
  await bob.signOut();
  assert.equal(bob.user(), null);
  await assert.rejects(bob.getState(), e => e.code === "tr/signed-out");
  await bob.signIn(mail("bob"), "pass-bob-1");
  assert.equal(bob.user().name, "Bilal");
});
