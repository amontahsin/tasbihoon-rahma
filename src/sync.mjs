// Tasbihoon Rahma, version 2: keeps the list on this phone and the copy in the account the same.
// The phone's list is always the working copy; nothing waits for the internet.
// - Every save builds on the copy it has seen (rev goes up by one) and carries its own id. The copy also says which save of each phone
//   arrived last ("ids"), so a phone that was closed or lost its connection in the middle of a save can tell whether that save arrived.
//   Nothing is lost and nothing is counted twice.
// - "base" is the last copy both sides had. It is written together with the list (the same number n in both), so they always match.
// - Saves are paced and counted: a phone can never save in a loop, and firestore.rules enforces the same limits.
import { LIST_V, clean, forCompare, isEmptyList } from "./list.mjs";
import { merge3, mergeUnknown, combine, sameStart } from "./merge.mjs";

/** firestore.rules has the same numbers. */
export const SAVE = { maxBytes: 500000, perDay: 400, dayMs: 864e5, phones: 20 };
const RETRY = [5e3, 15e3, 45e3, 12e4, 3e5, 9e5], SLOW = 20e3;
export const EMPTY = clean({});

/** Time to leave between two saves: short at first, longer the more this account has saved in the last 24 hours. */
export function gapFor(n, counting, urgent) {
  if (urgent && n < 120) return 4e3;
  const g = n < 60 ? 10e3 : n < 120 ? 60e3 : n < 200 ? 18e4 : n < 300 ? 6e5 : 18e5;
  return counting ? Math.max(g, 60e3) : g;
}
export function byteLength(s) { return new TextEncoder().encode(s).length; }

/**
 * cloud: { readState(), watchState(cb, onError), saveState(doc), accountLives() }
 * store: { load(), save(record) }, kept on the phone
 * list:  { read(), write(list, ids, prefs), clear(), prefs(), linked(), busy(), counting(), persist(n), seq(), backup(list) }
 * on:    { status(text), ask(question or null), gone() }
 * time:  { now(), set(fn, ms), clear(handle) }
 */
export function createSync({ cloud, store, list, on, online, time, rand = Math.random }) {
  let uid, rec, kept, question, stopWatch, other;
  let confirmed, remote, unsure, newer, big, maybe, urgent, limitTill, nextAt, sending, lastSave, seenAt, used, lastIds, refused, broken, missed, skew, since, told;
  const t = {};
  function reset() {
    for (const k of Object.keys(t)) off(k);
    if (stopWatch) stopWatch();
    uid = rec = kept = question = stopWatch = remote = sending = null; other = confirmed = unsure = newer = big = maybe = urgent = false;
    limitTill = nextAt = lastSave = seenAt = refused = broken = missed = skew = since = 0; used = { n: 0, win: 0 }; lastIds = [];
  }
  const later = (name, fn, ms) => { off(name); t[name] = time.set(() => { t[name] = null; fn(); }, Math.max(0, ms)); };
  function off(name) { if (t[name] != null) time.clear(t[name]); t[name] = null; }
  const wait = k => RETRY[Math.min(Math.max(k, 1), RETRY.length) - 1] * (0.8 + 0.4 * rand());
  const word = n => { let s = ""; while (s.length < n) s += rand().toString(36).slice(2); return s.slice(0, n); };
  const saveId = () => word(5) + Math.floor(time.now()).toString(36);
  /* ids is a list like "phone:save phone:save", the newest last */
  const lastOf = (ids, key) => { const e = ids.find(x => x.startsWith(key + ":")); return e ? e.slice(key.length + 1) : ""; };
  const parse = doc => { try { return clean(JSON.parse(doc.data)) || EMPTY; } catch (e) { return EMPTY; } };
  const prefsOf = doc => { try { return JSON.parse(doc.data).pref || null; } catch (e) { return null; } };
  const unchanged = here => forCompare(here, list.linked()) === forCompare(rec.base, list.linked());

  // ------------------------------------------------------------ what the phone remembers about the account's copy
  function commit() {
    const next = Object.assign({}, rec, { n: Math.max((kept && kept.n) || 0, list.seq() || 0) + 1 });
    store.save(Object.assign({}, next, { prev: kept || undefined }));   // both the old and the new record are there until the list itself has moved on
    list.persist(next.n);
    kept = next; rec = Object.assign({}, next);
  }
  function load() {
    const r = store.load(); if (!r || !r.uid) return null;
    const n = list.seq(), bare = x => { const y = Object.assign({}, x); delete y.prev; return y; };
    if (r.n === n) return bare(r);
    if (r.prev && r.prev.n === n) return bare(r.prev);
    return { uid: r.uid, lost: true };                                  // the list was put back from somewhere else: the last common copy is not known
  }

  // ------------------------------------------------------------ starting
  function start(who, opt = {}) {
    reset(); uid = who; since = time.now();
    const r = load();
    if (r && r.uid === uid) {
      if (r.lost) { rec = { uid, key: word(6), mine: "", rev: 0, head: "", base: EMPTY, up: null }; unsure = true; } else { kept = r; rec = Object.assign({}, r); }
      maybe = true; watch();
    } else { other = !!r; first(!!opt.fresh); }
    later("slow", tell, SLOW + 100); tell();                            // no answer after a while: say so
  }
  /* the first time this account is used on this phone */
  async function first(fresh) {
    const me = uid; let doc = null;
    if (!fresh) {
      if (!online()) return tell();                                     // wake() comes here again
      try { doc = await cloud.readState(); }
      catch (e) { if (uid !== me || rec || question) return; broken++; tell(); if (await isGone(e, me)) return; if (uid === me) later("first", () => first(false), wait(broken)); return; }
      if (uid !== me || rec || question) return;
    }
    broken = 0;
    if (doc && doc.v > LIST_V) { newer = true; return tell(); }
    const there = doc ? parse(doc) : EMPTY, here = list.read(), r = { uid, key: word(6), mine: "", rev: doc ? doc.rev : 0, head: doc ? doc.id : "", base: there, up: null };
    if (isEmptyList(there)) { if (other && !isEmptyList(here)) return put({ kind: "other", r, there }); }
    else if (isEmptyList(here)) list.write(there, {}, prefsOf(doc));
    else if (sameStart(here, there)) { list.backup(here); const m = mergeUnknown(here, there); list.write(m.list, m.ids); }
    else return put({ kind: "both", r, there, pref: prefsOf(doc) });
    begin(r);
  }
  function put(q) { question = q; on.ask({ kind: q.kind, there: q.there }); tell(); }
  function begin(r) { rec = r; maybe = true; commit(); watch(); tell(); }
  /** both: "both" | "acct" | "phone"; other: "keep" | "empty" */
  function choose(how) {
    const q = question; if (!q) return; question = null; on.ask(null);
    const here = list.read(); list.backup(here);
    if (q.kind === "other") { if (how === "empty") list.clear(); }
    else if (how === "both") { const m = combine(here, q.there); list.write(m.list, m.ids); }
    else if (how === "acct") list.write(q.there, {}, q.pref);
    begin(q.r);
  }

  // ------------------------------------------------------------ the account's copy, as the server has it
  function watch() {
    if (stopWatch) stopWatch(); off("watch"); confirmed = false; const me = uid; let live = true;
    const stop = cloud.watchState((doc, m) => { if (live && uid === me && rec && !m.cache && !m.pending) got(doc); },
      async e => { if (!live || uid !== me) return; live = false; stopWatch = null; confirmed = false; broken++; tell(); if (await isGone(e, me)) return; if (uid === me && !stopWatch) later("watch", watch, wait(broken)); });
    stopWatch = () => { live = false; stop(); };
  }
  async function isGone(e, me) {
    const c = String((e && e.code) || ""); if (!/permission-denied|unauthenticated|user-token|user-not-found|user-disabled/.test(c)) return false;
    const alive = await cloud.accountLives().catch(() => null);
    if (alive === false && uid === me) { on.gone(); return true; }
    return false;
  }
  function got(doc) {
    broken = 0; confirmed = true;
    if (!doc) return missing();
    off("miss"); missed = 0;
    newer = doc.v > LIST_V; if (newer) return tell();                   // saved by a newer version of the app: never write over it
    used = { n: doc.n || 0, win: doc.win || 0 }; lastIds = String(doc.ids || "").split(" ").filter(Boolean);
    const up = rec.up, last = lastOf(lastIds, rec.key); let moved = false;
    if (up) {
      const arrived = last === up.id, certain = arrived || (last === rec.mine && (last || lastIds.length < SAVE.phones));
      if (arrived || !certain) {                                        // this phone's save arrived (or it is too long ago to be certain: never count twice)
        if (doc.id === up.id && sending === up.id && doc.at) skew = doc.at - time.now();
        rec.base = up.data; rec.rev = up.rev; rec.head = up.id; rec.mine = up.id; rec.up = null; moved = true; refused = 0; sending = null; off("slow");
      } else if (doc.rev >= up.rev || !sending) { rec.up = null; moved = true; sending = null; }   // another phone was first, or it was never sent (the app was closed just before)
    }
    if (last && last !== rec.mine && !rec.up) { rec.key = word(6); rec.mine = ""; moved = true; }   // a phone set up from this one's backup saves under the same name: take a new one
    if (moved) commit();
    if (doc.id === rec.head) return next();
    remote = doc; take();
  }
  /* brings the account's copy into the list, but never under someone who is counting or typing */
  function take() {
    if (!remote || !rec) return;
    if (list.busy()) return tell();                                     // tick() comes here again
    const doc = remote, there = parse(doc), here = list.read(); remote = null; seenAt = time.now() + 3500 + 3000 * rand();   // two phones that both have something to add do not save at the same moment
    // no common copy, but the same list (put back from a backup, or saved anew by another phone after the copy was gone): the higher counts, not the sum
    if (unsure || (!rec.rev && sameStart(here, there))) { list.backup(here); const m = mergeUnknown(here, there); list.write(m.list, m.ids); }
    else if (!unchanged(here)) { list.backup(here); const m = merge3(rec.base, here, there); list.write(m.list, m.ids); }
    else list.write(there, {});
    unsure = false; maybe = true; rec.base = there; rec.rev = doc.rev; rec.head = doc.id; commit(); next();
  }
  /* There is no copy. In a new account the list goes up. If there was one before, the account is probably being deleted on another phone:
     only if the account is still there a good while later is the list saved again. */
  function missing() {
    used = { n: 0, win: 0 }; lastIds = [];
    if (!rec.rev) { if (rec.up && !sending) { rec.up = null; commit(); } if (!rec.up) next(); return; }
    if (t.miss != null) return;
    confirmed = false; const me = uid, k = ++missed; tell();
    later("miss", async () => {
      const alive = await cloud.accountLives().catch(() => null); if (uid !== me || !rec || confirmed) return;
      if (alive === false) return on.gone();
      if (alive && k > 1) { rec.rev = 0; rec.head = rec.mine = ""; rec.base = EMPTY; rec.up = null; sending = null; confirmed = true; maybe = true; missed = 0; commit(); return next(); }
      missing();
    }, k === 1 ? 15e3 : 60e3);
  }

  // ------------------------------------------------------------ saving
  function next(ms) { tell(); if (rec && !question) later("up", upload, ms == null ? 50 : ms); }
  /** The list on the phone may have changed. */
  function changed() { if (!rec || question) return; maybe = true; if (t.up == null && !rec.up) later("up", upload, 3000 + 3000 * rand()); }
  function upload() {
    if (!rec || question || newer) return;
    if (remote) return take();
    if (rec.up || !confirmed) return tell();                            // one save at a time, and never before the server's copy was seen: got() goes on from there
    const here = list.read();
    if (unchanged(here)) { maybe = big = false; limitTill = nextAt = 0; return tell(); }
    maybe = true; if (!online()) return tell();                         // wake() comes here again
    const now = time.now(), over = !used.win || (now + skew >= used.win + SAVE.dayMs && !(refused % 2));   // refused once: this phone's clock may be ahead
    limitTill = !over && used.n >= SAVE.perDay ? used.win + SAVE.dayMs - skew + 1000 : 0;
    nextAt = Math.max(limitTill, seenAt, lastSave ? lastSave + gapFor(over ? 0 : used.n, list.counting(), urgent) : 0);
    if (nextAt > now) { later("up", upload, nextAt - now); return tell(); }
    const text = JSON.stringify(Object.assign({}, here, { pref: list.prefs() })); big = byteLength(text) > SAVE.maxBytes; if (big) return tell();
    const up = rec.up = { id: saveId(), rev: rec.rev + 1, data: here }, me = uid;
    commit(); urgent = false; nextAt = 0; sending = up.id; lastSave = now; later("slow", tell, SLOW + 100);
    cloud.saveState({ v: LIST_V, data: text, rev: up.rev, id: up.id, ids: lastIds.filter(x => !x.startsWith(rec.key + ":")).concat(rec.key + ":" + up.id).slice(-SAVE.phones).join(" "), restart: over })
      .catch(e => { if (uid === me && sending === up.id) { sending = null; refusedSave(e); } });
    tell();
  }
  /* another phone saved first, or a limit was reached: look at the account's copy and go on from there, a little later each time */
  function refusedSave(e) {
    const me = uid, k = ++refused; tell();
    later("look", async () => {
      if (await isGone(e, me)) return;
      try { const doc = await cloud.readState(); if (uid === me && rec) got(doc); }
      catch (x) { if (uid === me && rec) refusedSave(x); }
    }, k === 1 ? 0 : wait(k - 1));
  }

  // ------------------------------------------------------------ what the app tells it
  /** Cheap, called on every redraw: the person may have stopped counting or typing. */
  function tick() { if (remote && !list.busy()) later("take", take, 0); else if (rec && nextAt && !list.counting() && lastSave + gapFor(used.n, false, false) < nextAt && !limitTill) { nextAt = 0; next(); } }
  /** The connection is back, or the app is in front again. */
  function wake() {
    if (!uid || question) return tell();
    if (!rec) { off("first"); if (!newer) first(false); }
    else if (!stopWatch) watch();
    else if (remote) take(); else next();
    tell();
  }
  /** The app goes to the background: save what is new, as far as the limits allow. */
  function background() { if (!rec) return; urgent = true; upload(); }
  /** Saves what is left and says whether everything is in the account. */
  async function finish(ms) {
    if (!rec) return false; const end = time.now() + ms;
    urgent = true; upload();
    while (time.now() < end && rec && (rec.up || remote || !unchanged(list.read()))) { await new Promise(r => time.set(r, 200)); if (rec && !rec.up) { urgent = true; upload(); } }
    return !!(rec && confirmed && !rec.up && !remote && unchanged(list.read()));
  }
  /** Stops. The record stays, so that signing in again to the same account goes on where it was. */
  function stop() { reset(); tell(); }
  /** After the account was deleted. */
  function forget() { reset(); store.save(null); tell(); }

  function status() {
    if (!uid || question) return "";
    if (newer) return "update";
    if (!online()) return "offline";
    if (broken > 1 || refused > 2) return "error";
    const now = time.now();
    if (!rec) return "loading";
    if (big) return "big";
    if (limitTill > now) return "limit";
    if (!confirmed && !rec.up) return now - since > SLOW ? "waiting" : "loading";
    if (rec.up || remote || maybe) return (rec.up && now - (lastSave || since) > SLOW) || nextAt - now > SLOW ? "waiting" : "saving";
    return "saved";
  }
  function tell() { const s = status(); if (s !== told) { told = s; on.status(s); } }

  reset();
  return { start, stop, forget, choose, changed, tick, wake, background, finish, status, record: () => rec };
}
