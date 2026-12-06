// Security rules tests. Run with the Firestore emulator:
//   npx firebase emulators:exec --project demo-tasbihoon --only firestore "node --test tests/rules.test.mjs"
import { test, before, after, beforeEach } from "node:test";
import { readFileSync } from "node:fs";
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import {
  doc, collection, getDoc, getDocs, setDoc, updateDoc, deleteDoc, query, where,
  arrayUnion, arrayRemove, deleteField, increment, Timestamp, serverTimestamp,
} from "firebase/firestore";

let env;
const day = 864e5;
const later = d => Timestamp.fromMillis(Date.now() + d * day);

before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-tasbihoon",
    firestore: { rules: readFileSync(new URL("../firebase/firestore.rules", import.meta.url), "utf8"), host: "127.0.0.1", port: 8080 },
  });
});
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

const as = who => env.authenticatedContext(who).firestore();
const anon = () => env.unauthenticatedContext().firestore();
async function seed(fn) { await env.withSecurityRulesDisabled(async ctx => fn(ctx.firestore())); }

/** A family "c1" owned by alice with bob in it, current code 11112222, and one shared loved one. */
async function family() {
  await seed(async db => {
    await setDoc(doc(db, "circles/c1"), {
      name: "Tanveer family", owner: "alice", memberIds: ["alice", "bob"],
      members: { alice: { name: "Alice", at: 1 }, bob: { name: "Bob", at: 2 } }, code: "11112222", at: 1, v: 1,
    });
    await setDoc(doc(db, "invites/11112222"), { cid: "c1", by: "alice", exp: later(10), at: 1 });
    await setDoc(doc(db, "circles/c1/people/p1"), {
      en: "Abdul Hameed", rel: "father", g: "m", death: null, addedBy: "alice", total: 10, duas: 2, readers: { alice: 12 }, at: 1,
    });
  });
}

// ------------------------------------------------------------------ own data
test("your own data: only you read and write it", async () => {
  const alice = as("alice");
  const mine = doc(alice, "users/alice/private/state");
  await assertSucceeds(setDoc(mine, { data: "{}", rev: 1, dev: "d1", v: 1, at: serverTimestamp() }));
  await assertSucceeds(getDoc(mine));
  await assertFails(getDoc(doc(as("bob"), "users/alice/private/state")));
  await assertFails(setDoc(doc(as("bob"), "users/alice/private/state"), { data: "{}", rev: 2, dev: "d2", v: 1 }));
  await assertFails(getDoc(doc(anon(), "users/alice/private/state")));
  await assertFails(setDoc(mine, { data: "{}", rev: 1, dev: "d1", v: 1, extra: true }));
  await assertFails(setDoc(mine, { data: { a: 1 }, rev: 1, dev: "d1", v: 1 }));
  // each save builds on the one before it: a phone that missed a newer save is refused
  await assertSucceeds(setDoc(mine, { data: "{\"a\":1}", rev: 2, dev: "d1", v: 1 }));
  await assertFails(setDoc(doc(as("alice"), "users/alice/private/state"), { data: "{\"b\":1}", rev: 2, dev: "d2", v: 1 }));
  await assertFails(setDoc(mine, { data: "{}", rev: 5, dev: "d1", v: 1 }));
  await assertSucceeds(setDoc(mine, { data: "{}", rev: 3, dev: "d2", v: 1 }));
  await assertSucceeds(deleteDoc(mine));
});

// ------------------------------------------------------------------ circles
test("a new family has only its maker in it", async () => {
  const alice = as("alice");
  const ok = { name: "Tanveer family", owner: "alice", memberIds: ["alice"], members: { alice: { name: "Alice", at: 1 } }, at: serverTimestamp(), v: 1 };
  await assertSucceeds(setDoc(doc(alice, "circles/a"), ok));
  await assertFails(setDoc(doc(alice, "circles/b"), { ...ok, memberIds: ["alice", "bob"], members: { alice: { name: "A", at: 1 }, bob: { name: "B", at: 1 } } }));
  await assertFails(setDoc(doc(alice, "circles/c"), { ...ok, owner: "bob" }));
  await assertFails(setDoc(doc(alice, "circles/d"), { ...ok, name: "" }));
  await assertFails(setDoc(doc(alice, "circles/e"), { ...ok, members: { alice: { name: "Alice", at: 1, admin: true } } }));
  await assertFails(setDoc(doc(anon(), "circles/f"), ok));
});

test("only members see a family", async () => {
  await family();
  await assertSucceeds(getDoc(doc(as("alice"), "circles/c1")));
  await assertSucceeds(getDoc(doc(as("bob"), "circles/c1")));
  await assertFails(getDoc(doc(as("carol"), "circles/c1")));
  await assertSucceeds(getDocs(query(collection(as("bob"), "circles"), where("memberIds", "array-contains", "bob"))));
  await assertFails(getDocs(collection(as("carol"), "circles")));
  await assertFails(getDocs(query(collection(as("carol"), "circles"), where("memberIds", "array-contains", "bob"))));
  await assertSucceeds(getDocs(collection(as("bob"), "circles/c1/people")));
  await assertFails(getDocs(collection(as("carol"), "circles/c1/people")));
  await assertFails(getDoc(doc(as("carol"), "circles/c1/people/p1")));
});

// ------------------------------------------------------------------ invites
test("invite codes: members make them, anyone signed in looks one up, nobody lists them", async () => {
  await family();
  const inv = (by, extra) => ({ cid: "c1", by, exp: later(14), at: serverTimestamp(), name: "Tanveer family", who: "Bob", ...extra });
  await assertSucceeds(setDoc(doc(as("bob"), "invites/33334444"), inv("bob")));
  await assertFails(setDoc(doc(as("carol"), "invites/55556666"), inv("carol")));       // not a member
  await assertFails(setDoc(doc(as("bob"), "invites/55556667"), inv("alice")));         // pretends to be alice
  await assertFails(setDoc(doc(as("bob"), "invites/55556668"), inv("bob", { exp: later(20) }))); // too long
  await assertFails(setDoc(doc(as("bob"), "invites/55556669"), inv("bob", { exp: later(-1) }))); // already over
  await assertFails(setDoc(doc(as("bob"), "invites/abc"), inv("bob")));                // not 8 digits
  await assertFails(setDoc(doc(as("bob"), "invites/55556670"), inv("bob", { admin: 1 })));
  await assertFails(setDoc(doc(as("bob"), "invites/33334444"), inv("bob")));           // taken: that is an update
  await assertSucceeds(getDoc(doc(as("carol"), "invites/33334444")));
  await assertFails(getDoc(doc(anon(), "invites/33334444")));
  await assertFails(getDocs(collection(as("carol"), "invites")));
  await assertFails(deleteDoc(doc(as("carol"), "invites/33334444")));
  await assertSucceeds(deleteDoc(doc(as("alice"), "invites/33334444")));               // the owner may
});

test("joining needs the family's current, unexpired code, and adds only yourself", async () => {
  await family();
  const carol = as("carol");
  const join = (code, extra = {}) => updateDoc(doc(carol, "circles/c1"), {
    memberIds: arrayUnion("carol"), "members.carol": { name: "Carol", at: 3 }, joinCode: code, ...extra,
  });
  await assertFails(join("99998888"));                                     // no such invite
  await seed(db => setDoc(doc(db, "invites/22223333"), { cid: "c1", by: "bob", exp: later(5), at: 1 }));
  await assertFails(join("22223333"));                                     // real invite, but not the current code
  await seed(db => setDoc(doc(db, "circles/c2"), { name: "Other", owner: "dave", memberIds: ["dave"], members: { dave: { name: "D", at: 1 } }, code: "44445555", at: 1, v: 1 }));
  await seed(db => setDoc(doc(db, "invites/44445555"), { cid: "c2", by: "dave", exp: later(5), at: 1 }));
  await assertFails(join("44445555"));                                     // another family's code
  await assertFails(updateDoc(doc(carol, "circles/c1"), {                 // brings someone else along
    memberIds: arrayUnion("carol", "erin"), "members.carol": { name: "Carol", at: 3 }, "members.erin": { name: "Erin", at: 3 }, joinCode: "11112222",
  }));
  await assertFails(join("11112222", { name: "Mine now" }));               // changes the family
  await assertFails(join("11112222", { owner: "carol" }));
  await assertSucceeds(join("11112222"));
  await assertSucceeds(getDoc(doc(carol, "circles/c1")));
  await assertFails(updateDoc(doc(carol, "circles/c1"), { "members.carol": { name: "Carol 2", at: 4 }, joinCode: "11112222x" })); // joins twice

  await seed(db => setDoc(doc(db, "invites/11112222"), { cid: "c1", by: "alice", exp: later(-1), at: 1 }));
  await assertFails(updateDoc(doc(as("frank"), "circles/c1"), {
    memberIds: arrayUnion("frank"), "members.frank": { name: "Frank", at: 3 }, joinCode: "11112222",
  }));                                                                     // expired
});

test("members leave by themselves; the owner removes, renames and hands over", async () => {
  await family();
  await seed(db => updateDoc(doc(db, "circles/c1"), { memberIds: ["alice", "bob", "carol"], "members.carol": { name: "Carol", at: 3 } }));
  const bob = as("bob"), alice = as("alice");
  await assertFails(updateDoc(doc(bob, "circles/c1"), { memberIds: arrayRemove("carol"), "members.carol": deleteField() }));
  await assertFails(updateDoc(doc(bob, "circles/c1"), { name: "Bob's family" }));
  await assertFails(updateDoc(doc(bob, "circles/c1"), { "members.alice": { name: "Al", at: 1 } }));
  await assertSucceeds(updateDoc(doc(bob, "circles/c1"), { "members.bob": { name: "Bobby", at: 2 } }));
  await assertSucceeds(updateDoc(doc(bob, "circles/c1"), { memberIds: arrayRemove("bob"), "members.bob": deleteField() }));
  await assertFails(getDoc(doc(bob, "circles/c1")));

  await assertFails(updateDoc(doc(alice, "circles/c1"), { memberIds: arrayUnion("dave"), "members.dave": { name: "Dave", at: 4 } }));
  await assertFails(updateDoc(doc(alice, "circles/c1"), { "members.carol": { name: "Not Carol", at: 3 } }));
  await assertFails(updateDoc(doc(alice, "circles/c1"), { owner: "dave" }));
  await assertSucceeds(updateDoc(doc(alice, "circles/c1"), { name: "The Tanveers" }));
  await assertSucceeds(updateDoc(doc(alice, "circles/c1"), { "members.alice": { name: "Alice T", at: 1 } }));
  // the owner leaves and hands over in one write
  await assertSucceeds(updateDoc(doc(alice, "circles/c1"), { owner: "carol", memberIds: arrayRemove("alice"), "members.alice": deleteField() }));
  const carol = as("carol");
  await seed(db => updateDoc(doc(db, "circles/c1"), { memberIds: ["carol", "bob"], "members.bob": { name: "Bob", at: 5 } }));
  await assertSucceeds(updateDoc(doc(carol, "circles/c1"), { memberIds: arrayRemove("bob"), "members.bob": deleteField() }));
  await assertFails(deleteDoc(doc(as("bob"), "circles/c1")));
  await assertSucceeds(deleteDoc(doc(carol, "circles/c1")));
});

test("any member can switch the family to a new code they made; only that code works after", async () => {
  await family();
  const bob = as("bob");
  await assertFails(updateDoc(doc(bob, "circles/c1"), { code: "77778888" }));          // no such invite
  await seed(db => setDoc(doc(db, "invites/66667777"), { cid: "c1", by: "alice", exp: later(5), at: 1 }));
  await assertFails(updateDoc(doc(bob, "circles/c1"), { code: "66667777" }));          // not his invite
  await assertSucceeds(setDoc(doc(bob, "invites/77778888"), { cid: "c1", by: "bob", exp: later(14), at: serverTimestamp() }));
  await assertSucceeds(updateDoc(doc(bob, "circles/c1"), { code: "77778888" }));
  await assertSucceeds(deleteDoc(doc(bob, "invites/11112222")));                       // the old code, now unused
  await assertFails(deleteDoc(doc(as("carol"), "invites/77778888")));
});

// ------------------------------------------------------------------ shared loved ones
test("shared loved ones: members add them; totals only go up; each reader changes only their own count", async () => {
  await family();
  const bob = as("bob"), carol = as("carol"), alice = as("alice");
  const p = { en: "Khadija Bibi", ar: "خديجة", rel: "grandmother", g: "f", death: { prec: "year", cal: "g", y: 2019 }, addedBy: "bob", total: 0, duas: 0, readers: {}, at: serverTimestamp() };
  await assertSucceeds(setDoc(doc(bob, "circles/c1/people/p2"), p));
  await assertFails(setDoc(doc(carol, "circles/c1/people/p3"), { ...p, addedBy: "carol" }));
  await assertFails(setDoc(doc(bob, "circles/c1/people/p4"), { ...p, total: 500 }));
  await assertFails(setDoc(doc(bob, "circles/c1/people/p5"), { ...p, addedBy: "alice" }));
  await assertFails(setDoc(doc(bob, "circles/c1/people/p6"), { ...p, secret: 1 }));
  await assertFails(setDoc(doc(bob, "circles/c1/people/p7"), { ...p, en: "" }));

  const p1 = doc(bob, "circles/c1/people/p1");
  await assertSucceeds(updateDoc(p1, { total: increment(33), duas: increment(1), "readers.bob": increment(34) }));
  await assertFails(updateDoc(p1, { total: increment(-5), "readers.bob": increment(1) }));
  await assertFails(updateDoc(p1, { total: increment(1), "readers.alice": increment(1) }));
  await assertFails(updateDoc(p1, { total: increment(200000), "readers.bob": increment(200000) }));
  await assertFails(updateDoc(p1, { "readers.bob": 0 }));                               // lowers his own count
  await assertFails(updateDoc(p1, { total: increment(1), "readers.bob": increment(1), addedBy: "bob" }));
  await assertFails(updateDoc(doc(carol, "circles/c1/people/p1"), { total: increment(1), "readers.carol": increment(1) }));

  await assertFails(updateDoc(p1, { en: "Changed by Bob" }));                           // alice shared him
  await assertSucceeds(updateDoc(doc(alice, "circles/c1/people/p2"), { en: "Khadija Begum" })); // the owner may
  await assertSucceeds(updateDoc(doc(bob, "circles/c1/people/p2"), { burial: "asr", death: null }));
  await assertFails(updateDoc(doc(bob, "circles/c1/people/p2"), { total: 5 }));               // a total without a reader
  await assertFails(updateDoc(doc(bob, "circles/c1/people/p2"), { addedBy: "carol" }));

  await assertFails(deleteDoc(p1));
  await assertSucceeds(deleteDoc(doc(bob, "circles/c1/people/p2")));
  await assertSucceeds(deleteDoc(doc(alice, "circles/c1/people/p1")));
});
