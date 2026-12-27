// Checks the real Firebase project before anyone uses it: are both sign-in methods on, is there a database, and has it the newest rules?
// It makes one made-up account, tries the rules with it, and deletes everything again.
//   npm run check:firebase                 (the config comes from FIREBASE_WEB_CONFIG or firebase/web-config.json, as in build-www.mjs)
//   TR_EMULATOR=1 npm run check:firebase   (the same on the local emulators)
import { firebaseConfig } from "./web-config.mjs";

const cfg = process.env.TR_EMULATOR ? { apiKey: "demo-key", projectId: "demo-tasbihoon" } : firebaseConfig();
if (!cfg) { console.error("No Firebase config yet: put the firebaseConfig block in firebase/web-config.json."); process.exit(2); }
const EMU = !!process.env.TR_EMULATOR, ACCOUNTS = EMU ? "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1" : "https://identitytoolkit.googleapis.com/v1";
const STORE = `${EMU ? "http://127.0.0.1:8080" : "https://firestore.googleapis.com"}/v1/projects/${cfg.projectId}/databases/(default)/documents`, PLACE = `projects/${cfg.projectId}/databases/(default)/documents`;

/** What each answer means and what to do about it. */
const HELP = [
  [/API key not valid|API_KEY_INVALID/i, "Google does not know this apiKey. Copy the firebaseConfig block again."],
  [/CONFIGURATION_NOT_FOUND/, "Authentication was never started. Open Authentication and press Get started."],
  [/ADMIN_ONLY_OPERATION/, "Anonymous is off. Switch it on under Authentication, Sign-in method."],
  [/OPERATION_NOT_ALLOWED|PASSWORD_LOGIN_DISABLED/, "Email/Password is off. Switch it on under Authentication, Sign-in method."],
  [/TOO_MANY_ATTEMPTS/, "Google saw too many new accounts from here. Wait an hour and try again."],
  [/has not been used|is disabled|SERVICE_DISABLED|database \S+ does not exist/i, "There is no database yet. Open Firestore and press Create database."],
];
const why = x => (HELP.find(([re]) => re.test(x.text)) || [0, `${x.status} ${x.text.replace(/\s+/g, " ").slice(0, 200)}`])[1];

async function ask(url, body, token, method = body ? "POST" : "GET") {
  const r = await fetch(url, { method, headers: Object.assign({ "content-type": "application/json" }, token ? { authorization: "Bearer " + token } : {}), body: body && JSON.stringify(body) });
  const text = await r.text(); let json = {}; try { json = JSON.parse(text); } catch (e) { /* not JSON: text says it */ }
  return { ok: r.ok, status: r.status, text, json };
}
const account = (what, body) => ask(`${ACCOUNTS}/accounts:${what}?key=${encodeURIComponent(cfg.apiKey)}`, body);
let bad = 0;
const say = (ok, what, help) => { if (!ok) bad++; console.log(`${ok ? "✓" : "✗"} ${what}${ok || !help ? "" : `. ${help}`}`); return ok; };
const refused = x => x.status === 403 && /insufficient permissions|PERMISSION_DENIED|evaluation error|false for/i.test(x.text) && !/has not been used|is disabled/i.test(x.text);

/* one save of a list, as src/cloud.mjs sends it */
function save(uid, token, rev, n) {
  const time = f => ({ fieldPath: f, setToServerValue: "REQUEST_TIME" });
  return ask(`${STORE}:commit`, { writes: [{
    update: { name: `${PLACE}/users/${uid}/private/state`, fields: { data: { stringValue: "{}" }, v: { integerValue: 2 }, rev: { integerValue: rev }, id: { stringValue: "check" + rev }, ids: { stringValue: "check:check" + rev }, n: { integerValue: n } } },
    updateTransforms: [time("at"), time("win")],
  }] }, token);
}

console.log(`Checking the Firebase project ${cfg.projectId}`);
let me = null, saved = false;
try {
  // a relative who joins with only a name
  const guest = await account("signUp", { returnSecureToken: true });
  if (say(guest.ok, "Joining with only a name (Anonymous)", why(guest))) me = guest.json;
  if (me) {
    const x = await save(me.localId, me.idToken, 1, 1);
    if (!say(refused(x), "A guest cannot save a list online", x.ok ? "The rules are old. Publish firebase/firestore.rules again." : why(x))) saved = x.ok;
  }
  // the guest adds an email; without a guest, a new account
  const mail = await account("signUp", Object.assign({ email: `check-${Date.now().toString(36)}@example.com`, password: "check-" + crypto.randomUUID(), returnSecureToken: true }, me ? { idToken: me.idToken } : {}));
  if (say(mail.ok, "Accounts with an email (Email/Password)", why(mail))) me = Object.assign({}, me, mail.json);
  if (mail.ok) {
    const own = `${STORE}/users/${me.localId}/private/state`, first = await ask(own, null, me.idToken);
    if (say(first.ok || (first.status === 404 && !/database \S+ does not exist/i.test(first.text)), "The database is there and lets you read your own list", refused(first) ? "The rules are not published. Copy firebase/firestore.rules into Firestore, Rules, and press Publish." : why(first))) {
      const OLD = "The rules are not the newest ones. Publish firebase/firestore.rules again.";
      const one = await save(me.localId, me.idToken, 1, 1); saved = saved || one.ok; say(one.ok, "Your list can be saved", OLD);
      const two = await save(me.localId, me.idToken, 2, 2); say(refused(two), "A second save in the same moment is refused", OLD);
      say(refused(await ask(`${STORE}/users/someone-else/private/state`, null, me.idToken)), "Nobody can read the list of someone else", OLD);
      say(refused(await ask(`${STORE}/invites/00000000`, null, me.idToken)), "Nobody can read an invite without entering its code", OLD);
      say(refused(await ask(`${STORE}/circles`, null, me.idToken)), "Nobody can look through the families", OLD);
    }
  }
} catch (e) { say(false, "Firebase could be reached", String((e && e.cause && e.cause.message) || e)); }
finally {
  if (me) {
    const gone = !saved || (await ask(`${STORE}/users/${me.localId}/private/state`, null, me.idToken, "DELETE")).ok, x = await account("delete", { idToken: me.idToken });
    say(gone && x.ok, "The made-up account is deleted again", why(x));
  }
}
console.log(bad ? `\n${bad} thing${bad > 1 ? "s" : ""} to put right.` : "\nEverything is ready.");
process.exitCode = bad ? 1 : 0;
