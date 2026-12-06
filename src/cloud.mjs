// Tasbihoon Rahma, version 2: the cloud layer.
// Sign-in, a copy of your own data for your other phones, and family circles.
// Firestore is only started once someone is signed in, so nothing leaves the phone for people who never sign in.
import { initializeApp, deleteApp } from "firebase/app";
import {
  initializeAuth, indexedDBLocalPersistence, browserLocalPersistence, inMemoryPersistence, connectAuthEmulator,
  onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword, sendPasswordResetEmail,
  updateProfile, signOut as fbSignOut, deleteUser, EmailAuthProvider, reauthenticateWithCredential,
} from "firebase/auth";
import {
  initializeFirestore, persistentLocalCache, persistentSingleTabManager, memoryLocalCache, connectFirestoreEmulator,
  doc, collection, getDoc, getDocs, setDoc, updateDoc, deleteDoc, onSnapshot, query, where,
  increment, arrayUnion, arrayRemove, deleteField, serverTimestamp, Timestamp, writeBatch, terminate, clearIndexedDbPersistence, waitForPendingWrites,
} from "firebase/firestore";

export const INVITE_DAYS = 14;
const NAME_MAX = 60, PERSON_MAX = 80;

function fail(code, message) { const e = new Error(message || code); e.code = code; return e; }
const clip = (s, max) => String(s == null ? "" : s).trim().slice(0, max);

/** 8 digits, from the phone's secure random source. */
export function makeCode() {
  const a = new Uint32Array(1);
  globalThis.crypto.getRandomValues(a);
  return String(a[0] % 100000000).padStart(8, "0");
}

/**
 * cfg.firebase: the web config from the Firebase console.
 * cfg.emulator: { auth: "http://127.0.0.1:9099", firestoreHost, firestorePort } for tests.
 * opts.memory: keep everything in memory (tests); opts.name: a separate app instance (tests with several people).
 */
export function createCloud(cfg, opts = {}) {
  const app = initializeApp(cfg.firebase, opts.name || "[DEFAULT]");
  const auth = initializeAuth(app, {
    persistence: opts.memory ? inMemoryPersistence : [indexedDBLocalPersistence, browserLocalPersistence],
  });
  if (cfg.emulator) connectAuthEmulator(auth, cfg.emulator.auth, { disableWarnings: true });

  let db = null;
  function fs() {
    if (!db) {
      db = initializeFirestore(app, {
        localCache: opts.memory ? memoryLocalCache() : persistentLocalCache({ tabManager: persistentSingleTabManager({}) }),
      });
      if (cfg.emulator) connectFirestoreEmulator(db, cfg.emulator.firestoreHost || "127.0.0.1", cfg.emulator.firestorePort || 8080);
    }
    return db;
  }
  /* After sign-out the copy kept on the phone for offline use is wiped, so the next person on this phone sees nothing of it. */
  async function dropLocal() {
    if (!db) return;
    const d = db; db = null;
    try { await terminate(d); } catch (e) { /* already stopped */ }
    if (!opts.memory) { try { await clearIndexedDbPersistence(d); } catch (e) { /* nothing stored */ } }
  }

  const current = () => auth.currentUser;
  const uid = () => { const u = current(); if (!u) throw fail("tr/signed-out"); return u.uid; };
  const info = u => (u ? { uid: u.uid, email: u.email || "", name: u.displayName || "" } : null);
  const circleRef = cid => doc(fs(), "circles", cid);
  const peopleCol = cid => collection(fs(), "circles", cid, "people");
  const stateRef = () => doc(fs(), "users", uid(), "private", "state");

  // ---------------------------------------------------------------- account
  async function signUp(email, password, name) {
    const r = await createUserWithEmailAndPassword(auth, String(email).trim(), password);
    const nm = clip(name, NAME_MAX);
    if (nm) await updateProfile(r.user, { displayName: nm });
    return info(r.user);
  }
  async function signIn(email, password) {
    const r = await signInWithEmailAndPassword(auth, String(email).trim(), password);
    return info(r.user);
  }
  /** Waits a few seconds for writes still on their way (when online), then signs out and wipes the phone's copy. */
  async function signOut() {
    if (db && (typeof navigator === "undefined" || navigator.onLine !== false)) {
      await Promise.race([waitForPendingWrites(db).catch(() => {}), new Promise(r => setTimeout(r, 4000))]);
    }
    await fbSignOut(auth); await dropLocal();
  }
  function resetPassword(email) { return sendPasswordResetEmail(auth, String(email).trim()); }

  /** The name the family sees. Updated in every circle you are in. */
  async function setName(name) {
    const nm = clip(name, NAME_MAX); if (!nm) throw fail("tr/no-name");
    await updateProfile(current(), { displayName: nm });
    const cs = await getDocs(query(collection(fs(), "circles"), where("memberIds", "array-contains", uid())));
    await Promise.all(cs.docs.map(c => updateDoc(c.ref, { [`members.${uid()}`]: { name: nm, at: (c.data().members[uid()] || {}).at || Date.now() } })));
    return info(current());
  }

  /** Removes your circles' membership, your synced data and the account itself. Asks for the password again first. */
  async function deleteAccount(password) {
    const u = current(); if (!u) throw fail("tr/signed-out");
    if (password != null) await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, password));
    const cs = await getDocs(query(collection(fs(), "circles"), where("memberIds", "array-contains", u.uid)));
    for (const c of cs.docs) await leaveCircle(c.id);
    await deleteDoc(stateRef());
    await deleteUser(u);
    await dropLocal();
  }

  // ---------------------------------------------------------------- your own data, on all your phones
  async function getState() {
    const s = await getDoc(stateRef());
    return s.exists() ? s.data() : null;
  }
  /** Saved on the phone at once and sent when there is a connection. The promise ends when the server has it. */
  function putState(data, rev, dev) {
    return setDoc(stateRef(), { data, rev, dev, v: 1, at: serverTimestamp() });
  }
  /** cb(state or null, { pending, cache }); also called when a write of this phone is confirmed by the server. */
  function watchState(cb, onError) {
    return onSnapshot(stateRef(), { includeMetadataChanges: true },
      s => cb(s.exists() ? s.data() : null, { pending: s.metadata.hasPendingWrites, cache: s.metadata.fromCache }), onError);
  }

  // ---------------------------------------------------------------- family circles
  function watchCircles(cb, onError) {
    const q = query(collection(fs(), "circles"), where("memberIds", "array-contains", uid()));
    return onSnapshot(q, s => cb(s.docs.map(d => ({ id: d.id, ...d.data() })), { cache: s.metadata.fromCache }), onError);
  }
  async function writeInvite(cid, circleName) {
    const u = current();
    for (let i = 0; i < 6; i++) {
      const code = makeCode();
      try {
        await setDoc(doc(fs(), "invites", code), {
          cid, by: u.uid, exp: Timestamp.fromMillis(Date.now() + INVITE_DAYS * 864e5), at: serverTimestamp(),
          name: clip(circleName, NAME_MAX), who: clip(u.displayName, NAME_MAX),
        });
        return code;
      } catch (e) {
        if (e.code !== "permission-denied") throw e; // a code that is already taken counts as an update, which is refused: try another
      }
    }
    throw fail("tr/no-code");
  }
  async function createCircle(name, myName) {
    const me = uid();
    const ref = doc(collection(fs(), "circles"));
    const nm = clip(name, NAME_MAX) || "Family";
    await setDoc(ref, {
      name: nm, owner: me, memberIds: [me],
      members: { [me]: { name: clip(myName, NAME_MAX) || "Me", at: Date.now() } },
      at: serverTimestamp(), v: 1,
    });
    const code = await writeInvite(ref.id, nm);
    await updateDoc(ref, { code });
    return { id: ref.id, code };
  }
  /** Any member makes a new code; the old one stops working. */
  async function newCode(cid) {
    const ref = circleRef(cid);
    const c = (await getDoc(ref)).data();
    const code = await writeInvite(cid, c.name);
    await updateDoc(ref, { code });
    if (c.code) { try { await deleteDoc(doc(fs(), "invites", c.code)); } catch (e) { /* already gone */ } }
    return code;
  }
  async function lookupCode(code) {
    const c = String(code || "").replace(/\D/g, "");
    if (c.length !== 8) throw fail("tr/bad-code");
    const s = await getDoc(doc(fs(), "invites", c));
    if (!s.exists()) throw fail("tr/bad-code");
    const d = s.data();
    if (d.exp.toMillis() < Date.now()) throw fail("tr/expired");
    return { code: c, cid: d.cid, name: d.name || "", who: d.who || "", exp: d.exp.toMillis() };
  }
  async function joinCircle(code, myName) {
    const { code: c, cid } = await lookupCode(code);
    const me = uid();
    try {
      await updateDoc(circleRef(cid), {
        memberIds: arrayUnion(me),
        [`members.${me}`]: { name: clip(myName, NAME_MAX) || "Me", at: Date.now() },
        joinCode: c,
      });
    } catch (e) {
      // already a member: the rules refuse a second join, which is fine
      if (e.code === "permission-denied") {
        const again = await getDoc(circleRef(cid)).catch(() => null);
        if (again && again.exists() && (again.data().memberIds || []).includes(me)) return cid;
      }
      throw e;
    }
    return cid;
  }
  async function deleteCircle(cid) {
    const ref = circleRef(cid);
    const c = (await getDoc(ref)).data();
    const people = await getDocs(peopleCol(cid));
    const b = writeBatch(fs());
    people.docs.forEach(p => b.delete(p.ref));
    await b.commit();
    if (c.code) { try { await deleteDoc(doc(fs(), "invites", c.code)); } catch (e) { /* already gone */ } }
    await deleteDoc(ref);
  }
  /** Leaving as the owner hands the circle to the member who joined first, in the same write; the last one to leave deletes it. */
  async function leaveCircle(cid) {
    const me = uid();
    const ref = circleRef(cid);
    const s = await getDoc(ref).catch(e => { if (e.code === "permission-denied") return null; throw e; });
    if (!s || !s.exists()) return;
    const c = s.data();
    const change = { memberIds: arrayRemove(me), [`members.${me}`]: deleteField() };
    if (c.owner === me) {
      const others = c.memberIds.filter(x => x !== me);
      if (!others.length) { await deleteCircle(cid); return; }
      change.owner = others[0];
    }
    await updateDoc(ref, change);
  }
  async function removeMember(cid, who) {
    await updateDoc(circleRef(cid), { memberIds: arrayRemove(who), [`members.${who}`]: deleteField() });
    return newCode(cid); // the old code could let them straight back in
  }
  function renameCircle(cid, name) {
    const nm = clip(name, NAME_MAX); if (!nm) throw fail("tr/no-name");
    return updateDoc(circleRef(cid), { name: nm });
  }

  // ---------------------------------------------------------------- loved ones shared with the family
  function watchPeople(cid, cb, onError) {
    return onSnapshot(peopleCol(cid), s => cb(s.docs.map(d => ({ id: d.id, ...d.data() })), { cache: s.metadata.fromCache }), onError);
  }
  function details(p) {
    const d = { en: clip(p.en, PERSON_MAX) || "?" };
    if (p.ar) d.ar = clip(p.ar, PERSON_MAX);
    if (p.rel) d.rel = clip(p.rel, 20);
    if (p.g) d.g = clip(p.g, 2);
    if (p.burial) d.burial = clip(p.burial, 20);
    if (p.death && typeof p.death === "object") {
      const x = {};
      for (const k of ["prec", "cal", "y", "m", "d"]) if (p.death[k] != null && p.death[k] !== "") x[k] = p.death[k];
      d.death = x;
    } else d.death = null;
    return d;
  }
  /** Returns the new document's id at once; the write itself is sent when there is a connection. */
  function sharePerson(cid, p) {
    const ref = doc(peopleCol(cid));
    const done = setDoc(ref, { ...details(p), addedBy: uid(), total: 0, duas: 0, readers: {}, at: serverTimestamp() });
    return { id: ref.id, done };
  }
  function editPerson(cid, p) { return updateDoc(doc(peopleCol(cid), p.id), details(p)); }
  function unsharePerson(cid, pid) { return deleteDoc(doc(peopleCol(cid), pid)); }
  /** What you read for a shared loved one is added to the family's total. Works offline and is sent later. */
  function addReading(cid, pid, n, duas) {
    const a = Math.max(0, Math.floor(n || 0)), b = Math.max(0, Math.floor(duas || 0));
    if (!a && !b) return Promise.resolve();
    return updateDoc(doc(peopleCol(cid), pid), { total: increment(a), duas: increment(b), [`readers.${uid()}`]: increment(a + b) });
  }

  /** Stops everything this instance started (used by the tests). */
  async function close() { if (db) { const d = db; db = null; try { await terminate(d); } catch (e) { /* already stopped */ } } await deleteApp(app); }

  return {
    close,
    onUser: cb => onAuthStateChanged(auth, u => cb(info(u))),
    user: () => info(current()),
    signUp, signIn, signOut, resetPassword, setName, deleteAccount,
    getState, putState, watchState,
    watchCircles, createCircle, newCode, lookupCode, joinCircle, leaveCircle, removeMember, renameCircle, deleteCircle,
    watchPeople, sharePerson, editPerson, unsharePerson, addReading,
  };
}
