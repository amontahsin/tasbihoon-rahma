// Tasbihoon Rahma, version 2: the cloud layer.
// Sign-in, the copy of your list that your phones share, and families.
// Firestore is only started once someone is signed in, so nothing leaves the phone for people who never sign in.
import { initializeApp, deleteApp } from "firebase/app";
import {
  initializeAuth, indexedDBLocalPersistence, browserLocalPersistence, inMemoryPersistence, connectAuthEmulator,
  onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword, signInAnonymously, sendPasswordResetEmail, sendEmailVerification,
  updateProfile, signOut as fbSignOut, deleteUser, reload, EmailAuthProvider, reauthenticateWithCredential, linkWithCredential,
} from "firebase/auth";
import {
  initializeFirestore, persistentLocalCache, persistentSingleTabManager, memoryLocalCache, connectFirestoreEmulator,
  doc, collection, getDocFromServer, getDocsFromServer, setDoc, updateDoc, deleteDoc, onSnapshot, query, where,
  increment, arrayUnion, arrayRemove, deleteField, serverTimestamp, writeBatch, terminate, clearIndexedDbPersistence, waitForPendingWrites,
} from "firebase/firestore";

/** firestore.rules enforces the same numbers. */
export const LIMITS = { inviteDays: 14, families: 5, members: 50, people: 60, triesPerHour: 10, name: 60, person: 80 };
const HOUR = 36e5, DAY = 864e5;

function fail(code, more) { return Object.assign(new Error(code), { code }, more); }
const denied = e => !!e && e.code === "permission-denied";
const clip = (s, max) => String(s == null ? "" : s).trim().slice(0, max);
const ms = x => (x && typeof x.toMillis === "function" ? x.toMillis() : 0);
/* When the server does not answer, nothing waits for good. A read is given up ("unavailable"). A write is not lost ("tr/kept"):
   it stays on this phone, and Firebase sends it by itself as soon as it can. */
const ANSWER = 20e3;
function inTime(p, code) { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(fail(code)), ANSWER); })]).finally(() => clearTimeout(t)); }
const read = ref => inTime(getDocFromServer(ref), "unavailable"), readAll = q => inTime(getDocsFromServer(q), "unavailable"), sent = p => inTime(p, "tr/kept");
/* small things that may just as well arrive a little later: a few seconds are enough */
const soon = p => Promise.race([p.catch(() => {}), new Promise(r => setTimeout(r, 6e3))]);

function random(n) { const a = new Uint32Array(1); globalThis.crypto.getRandomValues(a); return a[0] % n; }
/** 8 digits, from the phone's secure random source. */
export function makeCode() { return String(random(100000000)).padStart(8, "0"); }
function makeKey(n = 20) { const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"; let s = ""; for (let i = 0; i < n; i++) s += abc[random(62)]; return s; }
export const newMark = () => makeKey(10);

/**
 * cfg.firebase: the web config from the Firebase console.
 * cfg.emulator: { auth: "http://127.0.0.1:9099", firestoreHost, firestorePort } for tests.
 * opts.memory: keep everything in memory (tests); opts.name: a separate app instance (tests with several people).
 */
export function createCloud(cfg, opts = {}) {
  const app = initializeApp(cfg.firebase, opts.name || "[DEFAULT]");
  const auth = initializeAuth(app, { persistence: opts.memory ? inMemoryPersistence : [indexedDBLocalPersistence, browserLocalPersistence] });
  if (cfg.emulator) connectAuthEmulator(auth, cfg.emulator.auth, { disableWarnings: true });

  let db = null, saved = null;                 // saved: the last copy of the list that the server confirmed (its day window and number of saves)
  const places = {};                           // for each family: which shared loved one (key) is in which place
  function fs() {
    if (!db) {
      db = initializeFirestore(app, { localCache: opts.memory ? memoryLocalCache() : persistentLocalCache({ tabManager: persistentSingleTabManager({}) }) });
      if (cfg.emulator) connectFirestoreEmulator(db, cfg.emulator.firestoreHost || "127.0.0.1", cfg.emulator.firestorePort || 8080);
    }
    return db;
  }
  /* After sign-out the copy kept on the phone for offline use is wiped, so the next person on this phone sees nothing of it. */
  async function dropLocal() {
    saved = null; for (const k of Object.keys(places)) delete places[k];
    if (!db) return;
    const d = db; db = null;
    try { await terminate(d); } catch (e) { /* already stopped */ }
    if (!opts.memory) { try { await clearIndexedDbPersistence(d); } catch (e) { /* nothing stored */ } }
  }

  const current = () => auth.currentUser;
  const uid = () => { const u = current(); if (!u) throw fail("tr/signed-out"); return u.uid; };
  const info = u => (u ? { uid: u.uid, email: u.email || "", name: u.displayName || "", guest: !u.email, verified: !!u.emailVerified } : null);
  const circleRef = cid => doc(fs(), "circles", cid);
  const inviteRef = code => doc(fs(), "invites", code);
  const peopleCol = cid => collection(fs(), "circles", cid, "people");
  const stateRef = () => doc(fs(), "users", uid(), "private", "state");
  const triesRef = () => doc(fs(), "users", uid(), "private", "tries");
  const myCircles = () => readAll(query(collection(fs(), "circles"), where("memberIds", "array-contains", uid())));

  // ---------------------------------------------------------------- account
  /** The language of the emails that Firebase sends. */
  function setLanguage(lang) { auth.languageCode = lang; }
  const sendConfirm = u => sendEmailVerification(u).catch(() => {});       // never in the way: the account works without it
  async function signUp(email, password, name) {
    const r = await createUserWithEmailAndPassword(auth, String(email).trim(), password);
    const nm = clip(name, LIMITS.name);
    if (nm) await updateProfile(r.user, { displayName: nm }).catch(() => {});
    sendConfirm(r.user);
    return info(r.user);
  }
  async function signIn(email, password) {
    const r = await signInWithEmailAndPassword(auth, String(email).trim(), password);
    return info(r.user);
  }
  /** Someone who opened an invite: only a name, no email and no password. */
  async function guestIn(name) {
    const r = await signInAnonymously(auth);
    await updateProfile(r.user, { displayName: clip(name, LIMITS.name) || "Guest" }).catch(() => {});
    return info(r.user);
  }
  /** A guest becomes an account and keeps their place in every family. */
  async function addEmail(email, password) {
    const u = current(); if (!u) throw fail("tr/signed-out");
    await linkWithCredential(u, EmailAuthProvider.credential(String(email).trim(), password)).catch(e => { if (e.code !== "auth/provider-already-linked") throw e; });   // it was added, but the answer got lost
    await u.getIdToken(true);
    sendConfirm(u);
    return info(u);                                                         // watchCircles() tells the families
  }
  /** Waits a few seconds for writes still on their way (when online), then signs out and wipes the phone's copy. */
  async function signOut() {
    if (db && (typeof navigator === "undefined" || navigator.onLine !== false)) {
      await Promise.race([waitForPendingWrites(db).catch(() => {}), new Promise(r => setTimeout(r, 4000))]);
    }
    await fbSignOut(auth); await dropLocal();
  }
  function resetPassword(email) { return sendPasswordResetEmail(auth, String(email).trim()); }
  function confirmAgain() { return sendEmailVerification(current()); }
  /** true: the account is there (and its details are fresh); false: it was deleted or blocked; null: no answer. */
  async function accountLives() {
    const u = current(); if (!u) return false;
    try { await reload(u); return true; }
    catch (e) { return /user-token-expired|user-not-found|user-disabled|invalid-user-token/.test(e.code || "") ? false : null; }
  }
  /** The name the family sees. Updated in every family you are in. */
  async function setName(name) {
    const nm = clip(name, LIMITS.name); if (!nm) throw fail("tr/no-name");
    await updateProfile(current(), { displayName: nm });
    const cs = await myCircles();
    await soon(Promise.all(cs.docs.map(c => updateDoc(c.ref, { [`members.${uid()}.name`]: nm }))));
    return info(current());
  }
  /** Removes your place in your families, your saved list and the account itself. Asks for the password again first. */
  async function deleteAccount(password) {
    const u = current(); if (!u) throw fail("tr/signed-out");
    if (u.email) await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, password || ""));
    try {                                                                   // the account itself goes last, when all this has arrived
      const cs = await myCircles();
      for (const c of cs.docs) await leaveCircle(c.id);
      await sent(deleteDoc(triesRef()).catch(() => updateDoc(triesRef(), { code: "" }).catch(() => {})));   // the counter of this hour stays, without the code
      await sent(deleteDoc(stateRef()));
    } catch (e) { throw e.code === "tr/kept" ? fail("unavailable") : e; }
    try { await deleteUser(u); } catch (e) { if (u.email || e.code !== "auth/requires-recent-login") throw e; await fbSignOut(auth); }
    await dropLocal();
  }

  // ---------------------------------------------------------------- your list, on all your phones (src/sync.mjs decides when)
  function stateOf(s, confirmed) {
    if (!s.exists()) { if (confirmed) saved = null; return null; }
    const d = s.data(); if (confirmed) saved = { win: d.win, n: d.n };
    return { v: d.v, data: d.data, rev: d.rev, id: d.id, ids: d.ids, n: d.n, at: ms(d.at), win: ms(d.win) };
  }
  async function readState() { return stateOf(await read(stateRef()), true); }
  function saveState(x) {
    const again = !saved || x.restart;
    return setDoc(stateRef(), { v: x.v, data: x.data, rev: x.rev, id: x.id, ids: x.ids, at: serverTimestamp(), win: again ? serverTimestamp() : saved.win, n: again ? 1 : saved.n + 1 });
  }
  /** cb(copy or null, { pending, cache }): also called when the server confirms a save of this phone. */
  function watchState(cb, onError) {
    return onSnapshot(stateRef(), { includeMetadataChanges: true }, s => {
      const m = { pending: s.metadata.hasPendingWrites, cache: s.metadata.fromCache }; cb(stateOf(s, !m.pending && !m.cache), m);
    }, onError);
  }

  // ---------------------------------------------------------------- families
  function watchCircles(cb, onError) {
    const me = uid(), q = query(collection(fs(), "circles"), where("memberIds", "array-contains", me)), sure = {}, told = {};
    return onSnapshot(q, { includeMetadataChanges: true }, s => cb(s.docs.map(d => {
      const c = d.data({ serverTimestamps: "estimate" }), members = c.members || {}, u = current();
      if (!d.metadata.hasPendingWrites) sure[d.id] = c.code;                 // a new code only works once the server has it
      if (u && u.email && (members[me] || {}).g && !s.metadata.fromCache && !told[d.id]) { told[d.id] = true; updateDoc(d.ref, { [`members.${me}.g`]: deleteField() }).catch(() => {}); }   // you added your email: no longer a guest
      return { id: d.id, name: c.name, owner: c.owner, memberIds: c.memberIds || [], members, code: c.code, codeSure: sure[d.id] === c.code, codeUntil: ms(c.codeAt) + LIMITS.inviteDays * DAY };
    }), { cache: s.metadata.fromCache }), onError);
  }
  const newInvite = (cid, name) => { const u = current(), who = clip(u.displayName, LIMITS.name); return Object.assign({ cid, by: u.uid, at: serverTimestamp(), name }, who ? { who } : {}); };
  async function readCircle(cid) { const s = await read(circleRef(cid)); if (!s.exists()) throw fail("tr/gone"); return s.data(); }
  /* Writes a family together with its new code. A code that another family has is refused, then another one is tried.
     A write whose answer got lost is sent again by Firebase and then refused, because it is already there: so after a refusal, look first. */
  async function withCode(cid, write) {
    let last;
    for (let i = 0; i < 4; i++) {
      const code = makeCode(), b = writeBatch(fs()), name = await write(b, code);
      b.set(inviteRef(code), newInvite(cid, name));
      try { await sent(b.commit()); return code; } catch (e) { if (!denied(e)) throw e; last = e; }
      const now = await readCircle(cid).catch(() => null); if (now && now.code === code) return code;
    }
    throw last;
  }

  /** kept: the family is on this phone and goes online later; its code works from then on. */
  async function createCircle(name, myName) {
    const me = uid(), nm = clip(name, LIMITS.name) || "Family"; let refused = 0, kept = false;
    for (let k = 1; k <= LIMITS.families; k++) {
      const ref = circleRef(me + "_" + k);
      try { if ((await read(ref)).exists()) continue; }
      catch (e) { if (!denied(e)) throw e; if (++refused === LIMITS.families) throw e; continue; }   // a family you started and left is still there for the others
      const code = await withCode(ref.id, async (b, c) => {
        b.set(ref, { name: nm, owner: me, memberIds: [me], members: { [me]: { name: clip(myName, LIMITS.name) || "Me", at: serverTimestamp() } }, code: c, codeAt: serverTimestamp(), at: serverTimestamp(), v: 2 });
        return nm;
      }).catch(e => { if (e.code !== "tr/kept") throw e; kept = true; });
      return { id: ref.id, code, kept };
    }
    throw fail("tr/too-many-families");
  }
  /** The old code stops working in the same moment. */
  function newCode(cid) {
    return withCode(cid, async (b, code) => { const c = await readCircle(cid); b.update(circleRef(cid), { code, codeAt: serverTimestamp() }); b.delete(inviteRef(c.code)); return c.name; });
  }
  /** Looks up one code. Each new code is written down first; more than ten in an hour are refused. */
  async function lookupCode(code) {
    const c = String(code || "").replace(/\D/g, ""); if (c.length !== 8) throw fail("tr/bad-code");
    const t = await read(triesRef()), old = t.exists() ? t.data() : null, note = x => inTime(setDoc(triesRef(), x), "unavailable");
    if (t.metadata.hasPendingWrites) throw fail("unavailable");             // the last code is still on its way: until it has arrived, the invitation stays closed
    if (!old || old.code !== c) {
      const first = { code: c, n: 1, at: serverTimestamp() }, next = old && { code: c, n: old.n + 1, at: old.at }, over = !old || Date.now() - ms(old.at) >= HOUR;
      const full = old && old.n >= LIMITS.triesPerHour;
      try { if (!over && full) throw fail("permission-denied"); await note(over ? first : next); }
      catch (e) {                                                           // the phone's clock may be wrong: the server knows whether the hour is over
        if (!denied(e)) throw e;
        const now = await read(triesRef()); if (!now.exists()) throw e;
        if (now.data().code !== c) {                                         // otherwise it was written down after all
          if (over && full) throw fail("tr/too-many-tries");
          try { await note(over && next ? next : first); } catch (x) { throw denied(x) ? fail("tr/too-many-tries") : x; }
        }
      }
    }
    const s = await read(inviteRef(c)); if (!s.exists()) throw fail("tr/bad-code");
    const d = s.data(), until = ms(d.at) + LIMITS.inviteDays * DAY;
    if (until < Date.now()) throw fail("tr/expired");
    return { code: c, cid: d.cid, name: d.name || "", who: d.who || "", until };
  }
  async function joinCircle(code, myName) {
    const { code: c, cid } = await lookupCode(code), me = uid(), guest = !current().email;
    try {
      await sent(updateDoc(circleRef(cid), {
        memberIds: arrayUnion(me), joinCode: c,
        [`members.${me}`]: Object.assign({ name: clip(myName, LIMITS.name) || "Me", at: serverTimestamp() }, guest ? { g: true } : {}),
      }));
    } catch (e) {
      if (!denied(e)) throw e;
      const again = await read(circleRef(cid)).catch(() => null);           // already in it? Then all is well
      if (!again || !again.exists() || !(again.data().memberIds || []).includes(me)) throw fail("tr/full-or-old");
    }
    return cid;
  }
  /* only the last one in a family can delete it; its loved ones go first, so that nothing is left behind */
  async function deleteCircle(cid, c) {
    const people = await readAll(peopleCol(cid));
    await inTime(Promise.all(people.docs.map(p => deleteDoc(p.ref))), "unavailable");
    const b = writeBatch(fs()); b.delete(inviteRef(c.code)); b.delete(circleRef(cid));
    await sent(b.commit()).catch(async e => { if (!denied(e) || (await read(circleRef(cid))).exists()) throw e; });
  }
  /** An owner who leaves hands the family to whoever joined first and has an account. */
  async function leaveCircle(cid) {
    const me = uid(); let c;
    try { c = await readCircle(cid); } catch (e) { if (denied(e) || e.code === "tr/gone") return; throw e; }
    const others = c.memberIds.filter(x => x !== me); if (!others.length) return deleteCircle(cid, c);
    const change = { memberIds: arrayRemove(me), [`members.${me}`]: deleteField() };
    if (c.owner === me) change.owner = others.find(x => !(c.members[x] || {}).g) || others[0];
    await sent(updateDoc(circleRef(cid), change)).catch(async e => { if (!denied(e) || await readCircle(cid).then(x => x.memberIds.includes(me), x => !denied(x))) throw e; });
  }
  function removeMember(cid, who) {
    return withCode(cid, async (b, code) => { const c = await readCircle(cid); b.update(circleRef(cid), { memberIds: arrayRemove(who), [`members.${who}`]: deleteField(), code, codeAt: serverTimestamp() }); b.delete(inviteRef(c.code)); return c.name; });
  }
  async function renameCircle(cid, name) {
    const nm = clip(name, LIMITS.name); if (!nm) throw fail("tr/no-name");
    const c = await readCircle(cid), b = writeBatch(fs()); b.update(circleRef(cid), { name: nm }); b.update(inviteRef(c.code), { name: nm }); await sent(b.commit());
  }

  // ---------------------------------------------------------------- loved ones shared with the family
  function noted(cid, s) { const m = {}; s.docs.forEach(d => { m[d.data().key] = d.id; }); places[cid] = m; }
  function watchPeople(cid, cb, onError) {
    return onSnapshot(peopleCol(cid), { includeMetadataChanges: true }, s => { noted(cid, s); cb(s.docs.map(d => { const x = d.data({ serverTimestamps: "estimate" }); return Object.assign({}, x, { id: x.key, since: ms(x.at), waits: d.metadata.hasPendingWrites }); }), { cache: s.metadata.fromCache }); }, onError);
  }
  const placeRef = (cid, key) => { const p = (places[cid] || {})[key]; if (!p) throw fail("tr/not-shared"); return doc(peopleCol(cid), p); };
  /* the name and dates; never how this person is related to you, because that is different for everyone in the family */
  function details(p, none) {
    const d = { en: clip(p.en, LIMITS.person) || "?" }, put = (k, v) => { if (v) d[k] = v; else if (none) d[k] = none; };
    put("ar", clip(p.ar, LIMITS.person)); put("g", p.g === "f" || p.g === "m" ? p.g : ""); put("burial", clip(p.burial, 20));
    const x = {}; for (const k of ["prec", "cal", "y", "m", "d"]) if (p.death && p.death[k] != null && p.death[k] !== "") x[k] = p.death[k];
    put("death", Object.keys(x).length ? x : null);
    return d;
  }
  /** Returns the shared person's id at once; the write itself is sent when there is a connection. */
  function sharePerson(cid, p) {
    const key = makeKey(), body = Object.assign({ key }, details(p), { addedBy: uid(), total: 0, duas: 0, readers: {}, tok: {}, at: serverTimestamp() });
    const free = () => { const used = new Set(Object.values(places[cid] || {})), l = []; for (let i = 1; i <= LIMITS.people; i++) if (!used.has("p" + i)) l.push("p" + i); if (!l.length) throw fail("tr/people-full"); return l[random(l.length)]; };
    const put = async tries => {
      const place = free(); (places[cid] = places[cid] || {})[key] = place;
      try { await setDoc(doc(peopleCol(cid), place), body); }
      catch (e) { if (!denied(e)) throw e; noted(cid, await getDocsFromServer(peopleCol(cid))); if (places[cid][key]) return; if (!tries) throw e; return put(tries - 1); }   // someone else just took that place
    };
    return { id: key, done: put(2) };
  }
  function editPerson(cid, key, p) { return updateDoc(placeRef(cid, key), details(p, deleteField())); }
  async function unsharePerson(cid, key) { const ref = placeRef(cid, key); await deleteDoc(ref).catch(async e => { if (!denied(e) || (await getDocFromServer(ref)).exists()) throw e; }); }
  /** What you read for a shared loved one is added to the family's total. Works offline and is sent later.
      "mark" is new for each count: the same count sent again is refused, so it can never be added twice. */
  async function addReading(cid, key, n, duas, mark) {
    const a = Math.max(0, Math.floor(n || 0)), b = Math.max(0, Math.floor(duas || 0)); if (!a && !b) return;
    await updateDoc(placeRef(cid, key), { key, total: increment(a), duas: increment(b), [`readers.${uid()}`]: increment(a + b), [`tok.${uid()}`]: mark || newMark() });
  }

  /** Stops everything this instance started (used by the tests). */
  async function close() { if (db) { const d = db; db = null; try { await terminate(d); } catch (e) { /* already stopped */ } } await deleteApp(app); }

  return {
    close, LIMITS,
    onUser: cb => onAuthStateChanged(auth, u => cb(info(u))),
    user: () => info(current()),
    setLanguage, signUp, signIn, guestIn, addEmail, signOut, resetPassword, confirmAgain, accountLives, setName, deleteAccount,
    readState, saveState, watchState,
    watchCircles, createCircle, newCode, lookupCode, joinCircle, leaveCircle, removeMember, renameCircle,
    watchPeople, sharePerson, editPerson, unsharePerson, addReading,
  };
}
