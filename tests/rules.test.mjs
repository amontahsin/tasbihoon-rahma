// Security rules tests: what the app needs is allowed, and everything a stranger, a guest, a removed member or a changed app might try is refused.
// Run with the Firestore emulator: npm run test:cloud
import { test, before, after, beforeEach } from "node:test";
import { readFileSync } from "node:fs";
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import {
  doc, collection, collectionGroup, getDoc, getDocs, setDoc, updateDoc, deleteDoc, query, where, writeBatch,
  arrayUnion, arrayRemove, deleteField, increment, Timestamp, serverTimestamp,
} from "firebase/firestore";

let env;
const HOUR = 36e5, DAY = 864e5;
const ago = ms => Timestamp.fromMillis(Date.now() - ms);

before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-tasbihoon",
    firestore: { rules: readFileSync(new URL("../firebase/firestore.rules", import.meta.url), "utf8"), host: "127.0.0.1", port: 8080 },
  });
});
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

const as = who => env.authenticatedContext(who, { email: who + "@example.com" }).firestore();
const guest = who => env.authenticatedContext(who, {}).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const seed = fn => env.withSecurityRulesDisabled(async ctx => { await fn(ctx.firestore()); });
const ok = assertSucceeds, no = assertFails;

const FAM = "alice_1", CODE = "11112222", KEY = "AbcdefghijKLMNOPqrst";
/** Alice's family with Bob and Gina, who is a guest. Its code is 11112222 and it has one shared loved one. */
async function family(over = {}) {
  await seed(async db => {
    await setDoc(doc(db, "circles", FAM), Object.assign({
      name: "Khan family", owner: "alice", memberIds: ["alice", "bob", "gina"], code: CODE, codeAt: ago(DAY), at: ago(DAY), v: 2,
      members: { alice: { name: "Alice", at: ago(DAY) }, bob: { name: "Bob", at: ago(DAY) }, gina: { name: "Gina", at: ago(DAY), g: true } },
    }, over));
    await setDoc(doc(db, "invites", CODE), { cid: FAM, by: "alice", at: ago(DAY), name: "Khan family", who: "Alice" });
    await setDoc(doc(db, "circles", FAM, "people/p1"), { key: KEY, en: "Abdul Hameed", g: "m", addedBy: "bob", total: 10, duas: 2, readers: { alice: 12 }, tok: { alice: "a1" }, at: ago(DAY) });
  });
}
const invite = (cid, by, name = "Khan family") => ({ cid, by, at: serverTimestamp(), name, who: "Someone" });
const tried = (who, code = CODE) => seed(db => setDoc(doc(db, "users", who, "private/tries"), { code, n: 1, at: ago(1000) }));
const joining = (who, code = CODE, more) => ({ memberIds: arrayUnion(who), [`members.${who}`]: Object.assign({ name: who, at: serverTimestamp() }, more), joinCode: code });

// ------------------------------------------------------------------ your own list
const save = (rev, more) => Object.assign({ v: 2, data: "{}", rev, id: "s" + rev, ids: "a:s" + rev, at: serverTimestamp(), win: serverTimestamp(), n: 1 }, more);
const saved = (more, who = "alice") => seed(db => setDoc(doc(db, "users", who, "private/state"), Object.assign({ v: 2, data: "{}", rev: 7, id: "s7", ids: "a:s7", at: ago(10000), win: ago(HOUR), n: 5 }, more)));
const mine = (db, who = "alice") => doc(db, "users", who, "private/state");

test("your list: only you read and save it", async () => {
  await ok(setDoc(mine(as("alice")), save(1))); await ok(getDoc(mine(as("alice"))));
  for (const other of [as("bob"), guest("gina"), anon()]) { await no(getDoc(mine(other))); await no(setDoc(mine(other), save(2))); await no(deleteDoc(mine(other))); }
  await no(getDocs(collection(as("bob"), "users/alice/private"))); await no(getDocs(collectionGroup(as("bob"), "private"))); await no(getDocs(collection(as("alice"), "users")));
  await ok(deleteDoc(mine(as("alice"))));
});
test("your list: a save must build on the copy that is there", async () => {
  const me = mine(as("alice")), s = await saved().then(() => ({ win: null })); await seed(async db => { s.win = (await getDoc(mine(db))).data().win; });
  await no(setDoc(me, save(7, { win: s.win, n: 6 }))); await no(setDoc(me, save(9, { win: s.win, n: 6 }))); await ok(setDoc(me, save(8, { win: s.win, n: 6 })));
  await no(setDoc(mine(as("bob"), "bob"), save(2)), "the first save is number one");
});
test("your list: one save every 3 seconds, 400 in 24 hours", async () => {
  const me = mine(as("alice")); let win;
  await saved({ at: ago(1000) }); await seed(async db => { win = (await getDoc(mine(db))).data().win; }); await no(setDoc(me, save(8, { win, n: 6 })), "too soon");
  await saved({ n: 399 }); await seed(async db => { win = (await getDoc(mine(db))).data().win; }); await no(setDoc(me, save(8, { win, n: 399 })), "not counted"); await no(setDoc(me, save(8)), "a new day too early");
  await ok(setDoc(me, save(8, { win, n: 400 })));
  await saved({ n: 400 }); await seed(async db => { win = (await getDoc(mine(db))).data().win; }); await no(setDoc(me, save(8, { win, n: 401 }))); await no(setDoc(me, save(8, { win, n: 1 })));
  await saved({ n: 400, win: ago(DAY + 5000) }); await ok(setDoc(me, save(8)), "the next day starts again");
  await saved(); await seed(async db => { win = (await getDoc(mine(db))).data().win; }); await no(setDoc(me, save(8, { win, n: 6, at: ago(DAY) })), "the time comes from the server");
});
test("your list: 500 KB at most, counted in bytes, and nothing else next to it", async () => {
  const me = mine(as("alice"));
  await ok(setDoc(me, save(1, { data: "x".repeat(500000) }))); await seed(db => deleteDoc(mine(db)));
  await no(setDoc(me, save(1, { data: "x".repeat(500001) }))); await no(setDoc(me, save(1, { data: "د".repeat(250001) })));
  await no(setDoc(me, save(1, { extra: 1 }))); await no(setDoc(me, save(1, { data: { a: 1 } }))); await no(setDoc(me, save(1, { ids: "x".repeat(701) }))); await no(setDoc(me, save(1, { v: 1 }))); await no(setDoc(me, save(1, { n: 50 })));
  for (const p of ["users/alice", "users/alice/private/other", "users/alice/more/x", "anything/x"]) await no(setDoc(doc(as("alice"), p), { a: 1 }));
  await saved({ v: 3 }); let win; await seed(async db => { win = (await getDoc(mine(db))).data().win; }); await no(setDoc(me, save(8, { win, n: 6 })), "an older app never writes over a newer format");
});
test("guests do not store a list", async () => { await no(setDoc(mine(guest("gina"), "gina"), save(1))); });

// ------------------------------------------------------------------ codes
test("codes: ten different ones in an hour, and no way to start again earlier", async () => {
  const t = (db, who = "carol") => doc(db, "users", who, "private/tries"), me = t(as("carol"));
  await no(setDoc(me, { code: "00000001", n: 0, at: serverTimestamp() })); await no(setDoc(me, { code: "x", n: 1, at: serverTimestamp() })); await no(setDoc(me, { code: "00000001", n: 1, at: ago(2 * HOUR) }));
  await ok(setDoc(me, { code: "00000001", n: 1, at: serverTimestamp() })); let at = (await getDoc(me)).data().at;
  for (let n = 2; n <= 10; n++) await ok(setDoc(me, { code: "0000000" + (n % 10), n, at }));
  await no(setDoc(me, { code: "12345678", n: 11, at })); await no(setDoc(me, { code: "12345678", n: 1, at: serverTimestamp() })); await no(setDoc(me, { code: "12345678", n: 10, at })); await no(deleteDoc(me));
  await ok(updateDoc(me, { code: "" })); await no(setDoc(me, { code: "12345678", n: 1, at: serverTimestamp() })); await no(setDoc(me, { code: "12345678", n: 11, at }));
  await seed(db => updateDoc(t(db), { at: ago(HOUR + 2000) })); await ok(setDoc(me, { code: "12345678", n: 1, at: serverTimestamp() }));
  await seed(db => updateDoc(t(db), { at: ago(HOUR + 2000) })); await ok(deleteDoc(me));
  await no(getDoc(t(as("bob")))); await no(setDoc(t(as("bob")), { code: "00000001", n: 1, at: serverTimestamp() }));
});
test("codes: you see an invite only after writing down that you try it; nobody can list, make up or remove one", async () => {
  await family(); const db = as("carol"), inv = doc(db, "invites", CODE);
  await no(getDoc(inv)); await tried("carol", "99999999"); await no(getDoc(inv)); await ok(getDoc(doc(db, "invites/99999999"))); await tried("carol"); await ok(getDoc(inv));
  await no(getDocs(collection(db, "invites"))); await no(getDocs(query(collection(as("alice"), "invites"), where("cid", "==", FAM)))); await no(getDoc(doc(anon(), "invites", CODE)));
  await no(setDoc(doc(db, "invites/33334444"), invite(FAM, "carol"))); await no(setDoc(doc(as("bob"), "invites/33334444"), invite(FAM, "bob")), "not the family's code");
  await no(deleteDoc(inv)); await no(deleteDoc(doc(as("bob"), "invites", CODE)), "still in use"); await no(deleteDoc(doc(as("bob"), "invites/77778888")), "no way to find out which codes exist");
  await no(updateDoc(doc(as("bob"), "invites", CODE), { cid: "bob_1" })); await no(updateDoc(doc(as("bob"), "invites", CODE), { name: "Another name" }));
});

// ------------------------------------------------------------------ starting a family
function start(db, who, cid, over = {}, inv = {}) {
  const b = writeBatch(db), code = over.code || "55556666";
  b.set(doc(db, "circles", cid), Object.assign({ name: "New family", owner: who, memberIds: [who], members: { [who]: { name: who, at: serverTimestamp() } }, code, codeAt: serverTimestamp(), at: serverTimestamp(), v: 2 }, over));
  if (inv) b.set(doc(db, "invites", code), Object.assign(invite(cid, who, over.name || "New family"), inv));
  return b.commit();
}
test("starting a family: five for each account, always with its code, never for or as someone else", async () => {
  for (let k = 1; k <= 5; k++) { await ok(getDoc(doc(as("alice"), "circles/alice_" + k))); await ok(start(as("alice"), "alice", "alice_" + k, { code: "5555666" + k })); }
  await no(start(as("alice"), "alice", "alice_6", { code: "77770000" })); await no(start(as("alice"), "alice", "family", { code: "77770000" })); await no(start(as("carol"), "carol", "alice_1", { code: "77770000" }));
  await no(start(as("carol"), "alice", "carol_1")); await no(start(as("carol"), "carol", "carol_1", { memberIds: ["carol", "bob"], members: { carol: { name: "c", at: serverTimestamp() }, bob: { name: "b", at: serverTimestamp() } } }));
  await no(start(as("carol"), "carol", "carol_1", {}, null), "without its invite"); await no(start(as("carol"), "carol", "carol_1", {}, { cid: "alice_1" })); await no(start(as("carol"), "carol", "carol_1", { code: "55556661" }), "a code another family has");
  await no(start(as("carol"), "carol", "carol_1", { codeAt: ago(-DAY) })); await no(start(as("carol"), "carol", "carol_1", { name: "x".repeat(61) })); await no(start(as("carol"), "carol", "carol_1", { name: "" })); await no(start(as("carol"), "carol", "carol_1", { extra: true }));
  await no(start(guest("gina"), "gina", "gina_1")); await no(start(anon(), "x", "x_1")); await ok(start(as("carol"), "carol", "carol_1"));
});
test("only members see a family and its loved ones", async () => {
  await family(); const path = "circles/" + FAM;
  for (const db of [as("alice"), as("bob"), guest("gina")]) { await ok(getDoc(doc(db, path))); await ok(getDocs(collection(db, path, "people"))); await ok(getDoc(doc(db, path, "people/p1"))); }
  for (const db of [as("carol"), guest("someone"), anon()]) { await no(getDoc(doc(db, path))); await no(getDocs(collection(db, path, "people"))); await no(getDoc(doc(db, path, "people/p1"))); await no(getDocs(collection(db, "circles"))); await no(getDocs(collectionGroup(db, "people"))); }
  await ok(getDocs(query(collection(as("bob"), "circles"), where("memberIds", "array-contains", "bob")))); await no(getDocs(query(collection(as("carol"), "circles"), where("memberIds", "array-contains", "bob"))));
});

// ------------------------------------------------------------------ joining
test("joining: only with the family's current code, looked up first, and only yourself", async () => {
  await family(); const c = db => doc(db, "circles", FAM);
  await no(updateDoc(c(as("carol")), joining("carol")), "not looked up"); await tried("carol", "99999999"); await no(updateDoc(c(as("carol")), joining("carol"))); await no(updateDoc(c(as("carol")), joining("carol", "99999999")));
  await tried("carol");
  await no(updateDoc(c(as("carol")), joining("dave"))); await no(updateDoc(c(as("carol")), Object.assign(joining("carol"), { owner: "carol" }))); await no(updateDoc(c(as("carol")), Object.assign(joining("carol"), { name: "Mine now" })));
  await no(updateDoc(c(as("carol")), Object.assign(joining("carol"), { "members.bob": { name: "Not Bob", at: ago(1) } }))); await no(updateDoc(c(as("carol")), { joinCode: CODE, memberIds: ["carol"], members: { carol: { name: "c", at: serverTimestamp() } } }));
  await no(updateDoc(c(as("carol")), joining("carol", CODE, { g: true })), "not a guest"); await no(updateDoc(c(as("carol")), joining("carol", CODE, { name: "" }))); await no(updateDoc(c(as("carol")), joining("carol", CODE, { more: 1 })));
  await ok(updateDoc(c(as("carol")), joining("carol"))); await ok(getDoc(c(as("carol"))));
  await tried("guest1"); await no(updateDoc(c(guest("guest1")), joining("guest1")), "a guest is shown as a guest"); await ok(updateDoc(c(guest("guest1")), joining("guest1", CODE, { g: true })));
  await no(updateDoc(c(anon()), joining("nobody")));
});
test("joining: a code stops after 14 days, and a family has 50 places", async () => {
  await family({ codeAt: ago(14 * DAY + 5000) }); await tried("carol"); await no(updateDoc(doc(as("carol"), "circles", FAM), joining("carol")));
  const ids = ["alice"]; for (let i = 1; i < 49; i++) ids.push("m" + i); const members = {}; for (const i of ids) members[i] = { name: i, at: ago(DAY) };
  await family({ memberIds: ids, members }); await ok(updateDoc(doc(as("carol"), "circles", FAM), joining("carol")), "number 50"); await tried("dave"); await no(updateDoc(doc(as("dave"), "circles", FAM), joining("dave")), "number 51");
});

// ------------------------------------------------------------------ running a family
function change(db, up, code, old = CODE, by = "alice") {
  const b = writeBatch(db); b.update(doc(db, "circles", FAM), Object.assign({}, up, code ? { code, codeAt: serverTimestamp() } : {}));
  if (code) b.set(doc(db, "invites", code), invite(FAM, by)); if (old) b.delete(doc(db, "invites", old)); return b.commit();
}
test("a new code: any member with an account; the old one goes in the same moment", async () => {
  await family(); const c = db => doc(db, "circles", FAM);
  await no(updateDoc(c(as("bob")), { code: "33334444" })); await no(change(as("bob"), {}, "33334444", null, "bob"), "the old invite stays"); await no(change(as("carol"), {}, "33334444", CODE, "carol")); await no(change(guest("gina"), {}, "33334444", CODE, "gina"));
  await no(change(as("bob"), { name: "Bob's family" }, "33334444", CODE, "bob")); await no(updateDoc(c(as("bob")), { codeAt: serverTimestamp() }), "an old code made young again");
  await ok(change(as("bob"), {}, "33334444", CODE, "bob")); await tried("carol"); await no(updateDoc(c(as("carol")), joining("carol")), "the old code"); await tried("carol", "33334444"); await ok(updateDoc(c(as("carol")), joining("carol", "33334444")));
});
test("removing someone: only the owner, and the code changes in the same moment", async () => {
  await family(); const out = { memberIds: arrayRemove("bob"), "members.bob": deleteField() }, c = db => doc(db, "circles", FAM);
  await no(updateDoc(c(as("alice")), out), "the old code would let him back in"); await no(change(as("gina"), out, "33334444", CODE, "gina")); await no(change(as("bob"), { memberIds: arrayRemove("alice"), "members.alice": deleteField() }, "33334444", CODE, "bob"));
  await no(change(as("alice"), { memberIds: arrayRemove("bob") }, "33334444"), "his line stays"); await no(change(as("alice"), Object.assign({ "members.gina": { name: "Other", at: ago(1) } }, out), "33334444")); await no(change(as("alice"), { memberIds: arrayUnion("carol"), "members.carol": { name: "c", at: serverTimestamp() } }, "33334444"), "an owner cannot add anyone");
  await ok(change(as("alice"), out, "33334444")); await no(getDoc(c(as("bob")))); await no(getDocs(collection(as("bob"), "circles", FAM, "people"))); await tried("bob"); await no(updateDoc(c(as("bob")), joining("bob"))); await no(updateDoc(doc(as("bob"), "circles", FAM, "people/p1"), { en: "x" }));
});
test("leaving: only yourself; an owner hands the family over; the last one closes it", async () => {
  await family(); const c = db => doc(db, "circles", FAM), out = who => ({ memberIds: arrayRemove(who), ["members." + who]: deleteField() });
  await no(updateDoc(c(as("bob")), out("gina"))); await no(updateDoc(c(as("bob")), Object.assign(out("bob"), { owner: "gina" }))); await no(updateDoc(c(as("alice")), out("alice")), "a family without an owner"); await no(updateDoc(c(as("alice")), Object.assign(out("alice"), { owner: "carol" })));
  await no(deleteDoc(c(as("alice"))), "others are still in it"); await ok(updateDoc(c(guest("gina")), out("gina"))); await ok(updateDoc(c(as("alice")), Object.assign(out("alice"), { owner: "bob" })));
  await no(updateDoc(c(as("bob")), out("bob")), "nobody left"); await no(deleteDoc(c(as("bob"))), "its invite would stay"); await no(deleteDoc(c(as("alice"))));
  const db = as("bob"), b = writeBatch(db); b.delete(doc(db, "circles", FAM)); b.delete(doc(db, "invites", CODE)); await ok(b.commit());
});
test("names: the owner names the family, each member names only themselves", async () => {
  await family(); const c = db => doc(db, "circles", FAM);
  const b = (db, nm) => { const x = writeBatch(db); x.update(c(db), { name: nm }); x.update(doc(db, "invites", CODE), { name: nm }); return x.commit(); };
  await ok(b(as("alice"), "Our family")); await no(b(as("bob"), "Bob's")); await no(b(as("alice"), "")); await no(updateDoc(c(as("alice")), { owner: "bob" }));
  await ok(updateDoc(c(as("bob")), { "members.bob.name": "Bobby" })); await no(updateDoc(c(as("bob")), { "members.alice.name": "x" })); await no(updateDoc(c(as("alice")), { "members.bob.name": "x" })); await no(updateDoc(c(as("bob")), { "members.bob.name": "x".repeat(61) }));
  await ok(updateDoc(c(guest("gina")), { "members.gina.name": "Gi" })); await no(updateDoc(c(guest("gina")), { "members.gina.g": deleteField() })); await ok(updateDoc(c(as("gina")), { "members.gina.g": deleteField() }), "she added her email");
});

// ------------------------------------------------------------------ shared loved ones
const person = (who, more) => Object.assign({ key: "ZbcdefghijKLMNOPqrst", en: "Amina", g: "f", addedBy: who, total: 0, duas: 0, readers: {}, tok: {}, at: serverTimestamp() }, more);
test("sharing: every member, 60 places, starting from zero, never saying how you are related", async () => {
  await family(); const p = (db, k) => doc(db, "circles", FAM, "people", k);
  await ok(setDoc(p(as("alice"), "p2"), person("alice", { ar: "أمينة", death: { prec: "day", cal: "h", y: 1445, m: 9, d: 3 }, burial: "isha" }))); await ok(setDoc(p(guest("gina"), "p60"), person("gina")));
  for (const k of ["p0", "p61", "p02", "x", "p600"]) await no(setDoc(p(as("alice"), k), person("alice")));
  await no(setDoc(p(as("carol"), "p3"), person("carol"))); await no(setDoc(p(as("alice"), "p3"), person("bob"))); await no(setDoc(p(as("alice"), "p1"), person("alice")), "that place is taken");
  for (const bad of [{ rel: "father" }, { total: 5 }, { duas: 1 }, { readers: { bob: 5 } }, { tok: { bob: "x" } }, { en: "" }, { en: "x".repeat(81) }, { en: 5 }, { g: "x" }, { key: "short" }, { death: "2020" }, { death: { y: "2020" } }, { death: { y: 2020, note: "x" } }, { death: { m: 13 } }, { burial: "x".repeat(21) }, { note: "x" }, { at: ago(DAY) }]) await no(setDoc(p(as("alice"), "p3"), person("alice", bad)), JSON.stringify(bad));
});
test("editing and unsharing: whoever shared them, or the owner", async () => {
  await family(); const p = db => doc(db, "circles", FAM, "people/p1");
  await ok(updateDoc(p(as("bob")), { en: "Abdul Hameed Khan", death: { prec: "year", cal: "g", y: 2015 } })); await ok(updateDoc(p(as("alice")), { ar: "عبد الحميد", death: deleteField() }));
  await no(updateDoc(p(guest("gina")), { en: "x" })); await no(updateDoc(p(as("carol")), { en: "x" })); await no(updateDoc(p(as("bob")), { addedBy: "alice" })); await no(updateDoc(p(as("bob")), { total: 0 })); await no(updateDoc(p(as("bob")), { key: "ZZcdefghijKLMNOPqrst" })); await no(updateDoc(p(as("bob")), { en: "x", total: 500 })); await no(updateDoc(p(as("bob")), { rel: "father" }));
  await no(deleteDoc(p(guest("gina")))); await no(deleteDoc(p(as("carol")))); await ok(deleteDoc(p(as("bob"))));
});
test("counts: they only go up, by exactly what you add to your own number", async () => {
  await family(); let k = 0; const p = db => doc(db, "circles", FAM, "people/p1"), add = (who, z, d, own = z + d, more) => Object.assign({ key: KEY, total: increment(z), duas: increment(d), ["readers." + who]: increment(own), ["tok." + who]: "t" + (++k) }, more);
  await ok(updateDoc(p(as("bob")), add("bob", 33, 1))); await ok(updateDoc(p(guest("gina")), add("gina", 100000, 1000))); await ok(updateDoc(p(as("bob")), add("bob", 0, 1)));
  await no(updateDoc(p(as("bob")), add("bob", 5, 0, 5, { "tok.bob": "t3" })), "the same count sent twice"); await no(updateDoc(p(as("bob")), add("bob", 5, 0, 5, { "tok.alice": "x" })));
  await no(updateDoc(p(as("bob")), add("bob", 33, 0, 1)), "more than your own number"); await no(updateDoc(p(as("bob")), add("bob", 0, 0, 50))); await no(updateDoc(p(as("bob")), { total: increment(50) })); await no(updateDoc(p(as("bob")), add("alice", 5, 0)), "as someone else");
  await no(updateDoc(p(as("bob")), add("bob", -5, 0))); await no(updateDoc(p(as("bob")), add("bob", 10, -1))); await no(updateDoc(p(as("bob")), add("bob", 100001, 0))); await no(updateDoc(p(as("bob")), add("bob", 0, 1001))); await no(updateDoc(p(as("bob")), add("bob", 1.5, 0))); await no(updateDoc(p(as("bob")), add("bob", 5, 0, 5, { en: "x" })));
  await no(updateDoc(p(as("bob")), add("bob", 5, 0, 5, { key: "ZZcdefghijKLMNOPqrst" })), "someone else is in that place now"); await no(updateDoc(p(as("carol")), add("carol", 5, 0))); await no(updateDoc(p(anon()), add("x", 5, 0)));
  await seed(async db => { const d = (await getDoc(p(db))).data(); if (d.total !== 100043 || d.duas !== 1004 || d.readers.bob !== 35 || d.readers.gina !== 101000 || d.readers.alice !== 12) throw new Error("wrong totals " + JSON.stringify(d)); });
});
